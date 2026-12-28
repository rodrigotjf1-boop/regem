import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { HOJE, LojaDeTeste, abrirALoja, celular, codigo, em, insere, novo } from './a-loja-de-teste.teste-spec';
import { CONTAGEM_VAZIA } from './o-que-tem';
import { OsSeis, conferirPeloCodigo, semearOsSeis } from './os-seis-pedidos.teste-spec';
import type { ListaDaGerencia, ListaDoPresidente } from './pedidos-leitura.service';
import type { PedidoNovo } from './pedidos.service';
import { noDesenho } from './prototipo.teste-spec';
import { novaPessoa, olhoNoBanco } from './semear-a-pessoa.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DE DADOS com o banco: os seis do protótipo pela porta de verdade, com as contas que o script dele faz; e cada passo — guardar, ligar o
// cadastro, ver o documento, separar a gravação, lembrar e fechar — pelo toque repetido, pelo cruzado e por quem não pode.

export function provaDosPedidos(url: () => string): void {
  describe('os seis pedidos do protótipo', () => {
    let l: LojaDeTeste;
    let s: OsSeis;
    beforeAll(async () => {
      l = await abrirALoja(url());
      s = await semearOsSeis(l);
    });
    afterAll(() => l?.fechar());

    const lista = async (q: Record<string, string> = {}, unidade: string | null = null) => (await l.leitura.listar(l.paulo, unidade, q, HOJE)) as ListaDoPresidente;
    const daGerencia = async (u: LojaDeTeste['marina'], loja: string) => (await l.leitura.listar(u, loja, {}, HOJE)) as ListaDaGerencia;
    const gaveta = (id: string) => l.leitura.abrir(l.paulo, null, id, HOJE);
    const nomes = (r: ListaDoPresidente) => r.itens.map((i) => i.nome.split(' ')[0]);

    it('a lista: a ordem, as datas, as situações, as contagens e as frases saem iguais às do script do desenho', async () => {
      const r = await lista();
      expect(r.itens.map((i) => [i.nome, i.chegou, i.ultimo, i.seguro, i.feitoEm, i.situacao, i.nota])).toEqual(
        noDesenho(`PED.slice().sort(ordem).map(function (p) {
          return [p.nome, brc(p.em), p.feito ? null : brc(ultimo(p)), p.feito ? null : brc(seguro(p)), p.feito ? brc(p.feito) : null, sit(p), subSit(p)];
        })`),
      );
      expect(r.itens.map((i) => [i.quem, i.quer])).toEqual([
        ['Trabalha ou trabalhou na loja · Loja Centro', 'Cópia dos dados'], ['Cliente · Loja Centro', 'Apagar os dados'], ['Candidato · Loja Norte', 'Apagar a ficha da vaga'],
        ['Cliente · Loja Centro', 'Gravação da câmera: salão'], ['Cliente', 'Não receber promoção'], ['Cliente · Loja Norte', 'Cópia dos dados'],
      ]);
      expect(r.itens.map((i) => [i.tipo, i.gravador])).toEqual([['pedido', false], ['pedido', false], ['pedido', false], ['pedido', true], ['saida', false], ['pedido', false]]);
      expect(r.contagem).toEqual({ todos: 6, passou: 1, pronto: 2, loja: 1, feito: 2 });
      expect(r.faixa).toEqual({ tom: 'warn', titulo: '1 pedido passou do dia seguro', texto: 'Caio Moura: falta conferir quem é. O último dia é sexta, 21/05.' });
      expect(r.pede.map((p) => [p.nome, p.texto])).toEqual(
        noDesenho(`abertos().filter(function (p) { return sit(p) !== 'loja'; }).map(function (p) {
          return [p.nome, sit(p) === 'passou' ? 'Falta conferir quem é. Até ' + brs(ultimo(p)) : 'Pronto para apagar, até ' + brs(seguro(p))];
        })`),
      );
      expect(r.dias.map((e) => [e.dia, e.texto, e.qual, e.tom])).toEqual(
        noDesenho(`eventos().filter(function (e) { return e[4] !== 'vazou'; }).map(function (e) {
          var seguroDele = e[3] === 'seguro';
          return [brs(e[0]), e[1] + ', ' + e[2], seguroDele ? 'Dia seguro' : 'Último dia', seguroDele ? (ate(e[0]) <= 1 ? 'warn' : 'neu') : ate(e[0]) <= 2 ? 'crit' : 'neu'];
        })`),
      );
      expect(r).toMatchObject({
        papel: 'presidente', hoje: '2027-05-19', total: 6, pagina: 1, oferecerCardapio: true, guarda: [{ lojaId: l.CENTRO, dias: 30, registrado: false }],
        lojas: [{ id: l.CENTRO, nome: 'Loja Centro', hoje: '2027-05-19' }, { id: l.NORTE, nome: 'Loja Norte', hoje: '2027-05-19' }],
      });
    });

    it('os filtros: a loja, a situação e a busca do jeito que se lê; o que pede você não some com o filtro', async () => {
      expect(nomes(await lista({}, l.NORTE))).toEqual(['Talita', 'Renato']);
      const doCentro = await lista({ unidadeId: l.CENTRO });
      expect([nomes(doCentro), doCentro.contagem]).toEqual([['Caio', 'Bruna', 'Fabiana'], { todos: 3, passou: 1, pronto: 1, loja: 1, feito: 0 }]);
      expect(doCentro.pede.map((p) => p.nome)).toEqual(['Caio Moura', 'Bruna Teles', 'Talita Souza']);

      const prontos = await lista({ situacao: 'pronto' });
      expect([nomes(prontos), prontos.total, prontos.contagem.todos]).toEqual([['Bruna', 'Talita'], 2, 6]);
      expect(nomes(await lista({ situacao: 'feito' }))).toEqual(['João', 'Renato']);

      for (const [busca, acha] of [
        ['TALÍTA', ['Talita']], ['gravacao', ['Fabiana']], ['salao', ['Fabiana']], ['candidato', ['Talita']], ['ficha da vaga', ['Talita']], ['loja  norte', ['Talita', 'Renato']],
        ['joao', ['João']], ['promoção', ['João']], ['trabalhou', ['Caio']], ['%', []], ['não existe', []],
      ] as [string, string[]][]) {
        const r = await lista({ busca });
        expect([busca, nomes(r), r.contagem.todos, r.total]).toEqual([busca, acha, acha.length, acha.length]);
      }
    });

    it('a parte da gerente da Loja Centro: ver o documento e separar o trecho; dos outros, só que existem', async () => {
      const r = await daGerencia(l.marina, l.CENTRO);
      expect(r).toMatchObject({ papel: 'gerente', loja: { id: l.CENTRO, nome: 'Loja Centro' } });
      expect(r.partes.map((p) => ({ ...p, versao: null, numero: null }))).toEqual([
        {
          id: s.ids.caio, tipo: 'documento', titulo: 'Ver o documento: Caio Moura', texto: 'Na loja, sem tirar foto. Até sexta, 21/05', nome: 'Caio Moura', desde: '2027-05-06', ate: '2027-05-19',
          temCodigo: true, codigo: null, trecho: '', versao: null, numero: null,
        },
        {
          id: s.ids.fabi, tipo: 'gravacao', titulo: 'Separar a gravação de sábado, 15/05', texto: 'Salão, das 20h às 21h. Até sexta, 11/06', nome: null, desde: '2027-05-15', ate: '2027-05-19',
          temCodigo: false, codigo: null, trecho: 'Câmera: salão. Sábado, 15/05, das 20h às 21h.', versao: null, numero: null,
        },
      ]);
      expect(r.pedidos.map((p) => [p.titulo, p.texto, p.com])).toEqual([
        ['Fabiana Luz', 'Gravação da câmera: salão. Pediu em 16/05', 'voce'], ['Um cliente, pelo WhatsApp', 'Pediu em 12/05', 'presidente'], ['Caio Moura', 'Cópia dos dados. Pediu em 06/05', 'voce'],
      ]);
      // Nem por erro de resposta: o nome de quem ela não atende, o que a pessoa quer, o que a loja tem e telefone nenhum.
      const tudo = semSorteio(r);
      for (const segredo of ['Bruna', 'Teles', 'Apagar', 'cashback', 'pedidos"', 'Talita', 'Norte', ...Object.values(s.fones).map((x) => x.slice(-4))]) expect(tudo.replace('"pedidos":[', '')).not.toContain(segredo);
    });

    it('a do gerente da Loja Norte: nada a fazer, e só que existe um pedido com o presidente e outro já feito', async () => {
      const r = await daGerencia(l.nilo, l.NORTE);
      expect(r.partes).toEqual([]);
      expect(r.pedidos.map((p) => [p.titulo, p.texto, p.com])).toEqual([
        ['Um candidato, pelo WhatsApp', 'Pediu em 17/05', 'presidente'], ['Um cliente, pelo WhatsApp', 'Pediu em 13/04', 'feito'],
      ]);
      expect(JSON.stringify(r)).not.toMatch(/Talita|Renato|Caio|Fabiana|ficha|Cópia/);
    });

    it('a gaveta da cliente que quer apagar: quem é, o prazo, o que sai e o que fica, e a contagem que volta com o "apagar"', async () => {
      const g = await gaveta(s.ids.bruna);
      expect([g.topo.tom, g.topo.titulo, g.topo.texto]).toEqual(noDesenho(`topoPed(pedido('bruna'))`));
      expect(g.tem.itens.map((i) => [i.titulo, i.tom, i.destino])).toEqual(noDesenho(`temDe(pedido('bruna')).map(function (x) { return [x[0], x[2], x[3]]; })`));
      expect(g.tem).toMatchObject({ titulo: 'O que sai e o que fica', aviso: null });
      expect(g.tem.itens[3].detalhe.replace(/\s/g, ' ')).toBe('A pessoa perde R$ 8,40');
      expect(g.contagem).toEqual({ ...CONTAGEM_VAZIA, cadastros: 1, enderecos: 2, conversas: 1, pedidos: 12, notas: 2, cashback: 840 });
      expect(g.oPedido.map((x) => [x.rotulo, x.valor])).toEqual([
        ['Quem', 'Cliente, Loja Centro'], ['Quer', 'Apagar os dados'], ['Pediu em', 'quarta, 12/05, às 19:40'], ['Por onde', 'WhatsApp da loja'], ['Número', '3'],
      ]);
      expect(g.quemE).toMatchObject({
        estado: 'conferido', texto: 'O código no telefone do cadastro bateu em terça, 18/05.', codigo: null, cadastro: { nome: 'Bruna Teles', outroNome: false },
      });
      expect(g.prazo.map((x) => [x.rotulo, x.valor, x.nota])).toEqual([
        ['A lei dá', '15 dias', undefined], ['Último dia', 'quinta, 27/05', undefined], ['Dia seguro', 'sexta, 21/05', '5 dias antes, sem cair em dia parado'],
      ]);
      expect(g.aconteceu.map((e) => e.texto)).toEqual(['A pessoa pediu pela conversa', 'Achei o cadastro pelo telefone', 'Você mandou o código ao telefone do cadastro', 'O código bateu']);
      expect([g.acoes, g.fechos.map((x) => x.como)]).toEqual([['apagar', 'cashback', 'fechar'], ['desistiu']]);
      expect(g.textos.cashback).toContain('R$');
      // O telefone vai mascarado, e só a gaveta do presidente o leva.
      expect(JSON.stringify(g)).not.toContain(s.fones.bruna);
      expect(g.quemE.cadastro!.telefone).toMatch(new RegExp(`${s.fones.bruna.slice(-4)}$`));
    });

    it('a da candidata: a ficha, a entrevista e o banco de talentos', async () => {
      const g = await gaveta(s.ids.talita);
      expect([g.topo.tom, g.topo.titulo, g.topo.texto]).toEqual(noDesenho(`topoPed(pedido('talita'))`));
      expect(g.tem.itens.map((i) => [i.titulo, i.tom, i.destino])).toEqual(noDesenho(`temDe(pedido('talita')).map(function (x) { return [x[0], x[2], x[3]]; })`));
      expect(g.contagem).toEqual({ ...CONTAGEM_VAZIA, fichas: 1, entrevistas: 1, talentos: 1 });
      expect(g.quemE.texto).toBe('O código no telefone da ficha bateu em segunda, 17/05.');
      expect(g.acoes).toEqual(['apagar', 'fechar']);
    });

    it('a de quem trabalhou na loja: o que vai na cópia, o que está com a contabilidade, e o contrato assinado no papel conta', async () => {
      const g = await gaveta(s.ids.caio);
      expect([g.topo.tom, g.topo.titulo, g.topo.texto]).toEqual(noDesenho(`topoPed(pedido('caio'))`));
      // Marina é gerente e anotou o pedido: o salário e a proteção ficam de fora, e a gaveta diz (DP-4, depois do desenho). O resto é o do desenho.
      const dos = (x: { titulo: string }) => x.titulo === 'Salário e proteção';
      expect(g.tem.itens.filter(dos)).toEqual([
        { titulo: 'Salário e proteção', detalhe: 'Quem anotou o pedido foi a gerência. Se a pessoa quiser, é você quem entrega', tom: 'info', destino: 'Fica de fora' },
      ]);
      const doDesenho = g.tem.itens.filter((x) => !dos(x));
      expect(doDesenho.map((i) => [i.titulo, i.tom, i.destino])).toEqual(
        noDesenho<string[][]>(`temDe(pedido('caio')).map(function (x) { return [x[0], x[2], x[3]]; })`).map((x) => [x[0], x[1], x[2].replace('contadora', 'contabilidade')]),
      );
      expect(doDesenho.map((i) => i.detalhe)).toEqual([
        'Sem o texto do contrato, que traz o salário', 'De agosto de 2026 a abril de 2027', '9 meses', 'Só as dos últimos 90 dias. As outras já saíram', 'O Regem não guarda. Estão com Rita',
        'Aparece na escala. Sai coberto',
      ]);
      expect(g.acoes).toEqual(['lembrar', 'codigo', 'documento', 'cadastro', 'responder', 'fechar']);
      expect(g).toMatchObject({ quem: 'equipe', quer: 'copia', contagem: null, quemE: { estado: 'falta' }, tem: { titulo: 'O que vai na cópia' } });
      expect(g.oPedido[3].valor).toBe('Na loja, com Marina');
    });

    it('a da gravação: o prazo é o do gravador, e o cadastro não muda', async () => {
      const g = await gaveta(s.ids.fabi);
      expect(g.tem.itens.map((i) => [i.titulo, i.detalhe, i.destino])).toEqual([
        ['Câmera: salão', 'Sábado, 15/05, das 20h às 21h', 'Falta separar'], ['Cadastro', 'Nenhum ligado a este pedido', 'Nada'],
      ]);
      expect(g.prazo.map((x) => [x.rotulo, x.valor])).toEqual([
        ['Gravado em', 'sábado, 15/05'], ['O gravador guarda', '30 dias'], ['Apaga em', 'segunda, 14/06'], ['Dia seguro', 'sexta, 11/06'],
      ]);
      expect(g).toMatchObject({ quemE: { estado: 'nao_precisa' }, gravacao: { trecho: 'Câmera: salão. Sábado, 15/05, das 20h às 21h.', quem: null, temFoto: false }, dias: { gravado: '2027-05-15' } });
      expect(g.acoes).toEqual(['lembrar', 'separei', 'responder', 'entregar', 'fechar']);
      expect(g.textos.resposta).toMatch(/^Oi, Fabiana\.[\s\S]*só à polícia ou à Justiça[\s\S]*Paulo, Loja Centro$/);
    });

    it('a do pedido feito vem da prova, e a de quem escreveu SAIR só mostra', async () => {
      const g = await gaveta(s.ids.renato);
      expect(g.tem.itens.map((i) => [i.titulo, i.detalhe, i.tom, i.destino])).toEqual(noDesenho(`temDe(pedido('renato'))`));
      expect(g.topo.titulo).toBe(noDesenho<string[]>(`topoPed(pedido('renato'))`)[1]);
      expect(g).toMatchObject({ situacao: 'feito', acoes: ['prova'], fechos: [], prazo: [], textos: { resposta: null } });

      const j = await l.leitura.abrirSaida(l.paulo, s.ids.joao, HOJE);
      expect(j).toMatchObject({ tipo: 'saida', quem: 'cliente', quer: 'promocao', titulo: 'João Prado', acoes: [], quemE: { estado: 'nao_precisa' }, tem: { titulo: 'O que mudou' } });
      expect(j.topo.titulo).toBe(noDesenho<string[]>(`topoPed(pedido('joao'))`)[1]);
      expect(j.oPedido.map((x) => x.valor)).toEqual(['Cliente', 'Não receber promoção', 'terça, 18/05, às 20:02', 'WhatsApp da loja']);
    });

    it('quem não pode, não abre: a gerência, o suporte e outra empresa', async () => {
      for (const id of [s.ids.bruna, s.ids.caio]) await expect(l.leitura.abrir(l.marina, l.CENTRO, id, HOJE)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(l.leitura.abrirSaida(l.marina, s.ids.joao, HOJE)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(l.leitura.equipe(l.marina, l.CENTRO, '')).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(l.leitura.abrir(l.suporte, null, s.ids.bruna, HOJE)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(l.leitura.listar(l.suporte, null, {}, HOJE)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
      for (const id of [s.ids.bruna, randomUUID(), 'x']) await expect(l.leitura.abrir(l.vizinho, null, id, HOJE)).rejects.toMatchObject(codigo('PEDIDO_NAO_ENCONTRADO'));
      await expect(l.leitura.abrirSaida(l.vizinho, s.ids.joao, HOJE)).rejects.toMatchObject(codigo('PEDIDO_NAO_ENCONTRADO'));
      // Com a Loja Norte escolhida no alto da tela, o pedido do Centro não é dela.
      await expect(l.leitura.abrir(l.paulo, l.NORTE, s.ids.bruna, HOJE)).rejects.toMatchObject(codigo('PEDIDO_NAO_ENCONTRADO'));
      expect((await l.leitura.listar(l.vizinho, null, {}, HOJE)) as ListaDoPresidente).toMatchObject({ itens: [], contagem: { todos: 0 }, pede: [], dias: [], faixa: null });
      // O cabeçalho da loja vem do navegador: o que não tem a forma de um id não alcança nada.
      expect((await daGerencia(l.marina, 'x')).pedidos).toEqual([]);
    });

    it('na Central de Atendimento aparecem os que chegaram pelo WhatsApp, com o mesmo prazo; o suporte não recebe nada', async () => {
      const paulo = await l.leitura.noAtendimento(l.paulo, null, HOJE);
      expect(paulo.itens.map((i) => [i.id, i.titulo, i.texto, i.nota])).toEqual([
        [s.ids.bruna, 'Bruna Teles', 'Apagar os dados · Loja Centro', 'Dia seguro: em 2 dias'], [s.ids.talita, 'Talita Souza', 'Apagar a ficha da vaga · Loja Norte', 'Dia seguro: em 7 dias'],
      ]);
      const marina = await l.leitura.noAtendimento(l.marina, l.CENTRO, HOJE);
      expect(marina.itens.map((i) => [i.titulo, i.texto])).toEqual([['Um cliente, pelo WhatsApp', 'Pediu em 12/05']]);
      expect(await l.leitura.noAtendimento(l.suporte, null, HOJE)).toEqual({ itens: [] });
    });

    it('quem trabalha ou trabalhou na loja, para ligar o pedido: o nome, a função e se já saiu', async () => {
      const todos = await l.leitura.equipe(l.paulo, null, undefined);
      expect(todos.itens.map((i) => i.nome)).toEqual(['Marina Alves', 'Nilo Ramos', 'Paulo Reis', 'Sônia Prado', 'Caio Moura']);
      expect((await l.leitura.equipe(l.paulo, null, 'caío')).itens).toEqual([{ id: s.pessoas.caio, nome: 'Caio Moura', detalhe: 'Chapeiro · Loja Centro · já saiu' }]);
      expect((await l.leitura.equipe(l.paulo, l.NORTE, '')).itens.map((i) => i.nome)).toEqual(['Nilo Ramos', 'Paulo Reis', 'Sônia Prado']);
      expect((await l.leitura.equipe(l.vizinho, null, 'caio')).itens).toEqual([]);
    });

    it('com a separação por empresa ligada no banco, a lista, a gaveta e a Central saem iguais', async () => {
      const b = l.comBarreira.leitura;
      await comEmpresaNoBanco(l.T, async () => {
        expect(await b.listar(l.paulo, null, {}, HOJE)).toEqual(await lista());
        expect(await b.listar(l.marina, l.CENTRO, {}, HOJE)).toEqual(await daGerencia(l.marina, l.CENTRO));
        for (const id of [s.ids.bruna, s.ids.caio, s.ids.renato]) expect(await b.abrir(l.paulo, null, id, HOJE)).toEqual(await gaveta(id));
        expect(await b.noAtendimento(l.paulo, null, HOJE)).toEqual(await l.leitura.noAtendimento(l.paulo, null, HOJE));
      });
    });

    it('a trilha e "o que aconteceu" não levam nome nem telefone de quem pediu', async () => {
      const escrito = JSON.stringify([
        await l.q(`select detalhe, acao from audit_log where tenant_id = $1 and tipo = 'lgpd'`, [l.T]), await l.q(`select tipo, detalhe from dados_pedido_evento where tenant_id = $1`, [l.T]),
      ]);
      for (const x of ['Caio', 'Bruna', 'Fabiana', 'Talita', 'Renato', ...Object.values(s.fones)]) expect(escrito).not.toContain(x);
      expect((await l.trilha(s.ids.bruna)).map((t) => [t.acao, t.actor_id, t.unidade_id])).toEqual([
        ['dados.criar', null, l.CENTRO], ['dados.codigo', l.paulo.colaboradorId, l.CENTRO], ['dados.conferiu', l.paulo.colaboradorId, l.CENTRO],
      ]);
    });

    it('os feitos se leem em páginas, sem pular nem repetir', async () => {
      const outra = await abrirALoja(url());
      try {
        await outra.semTravas(async (c) => {
          await insere(c, 'dados_ajuste', { tenant_id: outra.T, proximo_numero: 56 });
          for (let n = 1; n <= 55; n++) {
            await insere(c, 'dados_pedido', {
              tenant_id: outra.T, unidade_id: outra.CENTRO, numero: n, quem: 'cliente', quer: 'copia', por_onde: 'loja', pediu_dia: '2027-05-01', nome: `Pessoa ${String(n).padStart(2, '0')}`,
              desfecho: 'copia_impressa', feito_dia: '2027-05-03', feito_em: em('2027-05-03', '10:00'),
            });
          }
        });
        await outra.pedidos.criar(outra.paulo, null, novo({ nome: 'Lia Campos', lojaId: outra.CENTRO }), HOJE);
        const pagina = async (n: number) => (await outra.leitura.listar(outra.paulo, null, { pagina: String(n) }, HOJE)) as ListaDoPresidente;
        const [p1, p2, p3] = [await pagina(1), await pagina(2), await pagina(3)];
        expect([p1.itens.length, p2.itens.length, p3.itens.length, p1.total]).toEqual([50, 6, 0, 56]);
        // O que está aberto primeiro; dos feitos no mesmo dia, o mais novo primeiro.
        expect(p1.itens.slice(0, 4).map((i) => i.nome)).toEqual(['Lia Campos', 'Pessoa 55', 'Pessoa 54', 'Pessoa 53']);
        expect(p2.itens.at(-1)?.nome).toBe('Pessoa 01');
        expect(new Set([...p1.itens, ...p2.itens].map((i) => i.id)).size).toBe(56);
      } finally {
        await outra.fechar();
      }
    });
  });

  describe('alguém pediu', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());
    afterEach(() => l.limpar());

    const criar = (d: Partial<PedidoNovo>, u = l.paulo, unidade: string | null = l.CENTRO) => l.pedidos.criar(u, unidade, novo(d), HOJE);
    /** A fila da empresa: quem segura esta linha segura todo pedido novo. */
    const FILA = (): [string, unknown[]] => ['select 1 from dados_ajuste where tenant_id = $1 for update', [l.T]];

    it('guarda e acha o cadastro pelo telefone, escrito de qualquer jeito; só o presidente fica sabendo que achou', async () => {
      const fone = celular();
      const id = await l.cliente('Bruna Teles', fone);
      const r = await criar({ telefone: `+55 (11) ${fone.slice(3, 7)}-${fone.slice(7)}` });
      expect(r).toEqual({ id: expect.any(String), numero: 1, versao: 1, achou: true });
      expect(await l.pedido(r.id)).toMatchObject({ nome: 'Bruna Teles', quem: 'cliente', cliente_id: id, candidato_id: null, unidade_id: l.CENTRO, criado_por_nome: 'Paulo Reis', pediu_hora: '09:20:00' });

      const outro = celular();
      await l.cliente('Lia Campos', outro);
      const dela = await l.pedidos.criar(l.marina, l.CENTRO, novo({ nome: 'Lia Campos', telefone: outro, dia: '2027-05-10' }), HOJE);
      expect(Object.keys(dela).sort()).toEqual(['id', 'numero', 'versao']);
      expect(await l.pedido(dela.id)).toMatchObject({ cliente_id: expect.any(String), pediu_hora: null });
    });

    it('o telefone que a pessoa disse agora não fica em lugar nenhum', async () => {
      const g = novaPessoa(l.T, l.CENTRO);
      const r = await criar({ nome: 'Rosa Pires', telefone: g.outroJeito });
      expect(r.achou).toBe(false);
      const olho = await olhoNoBanco(l.url);
      try {
        expect(await olho.ondeEsta(g)).toEqual([]);
      } finally {
        await olho.fechar();
      }
    });

    it('o cliente que só tem ficha de vaga, o candidato que só tem cadastro, e a ficha da loja do pedido primeiro', async () => {
      const [a, b] = [celular(), celular()];
      const naNorte = await l.candidato('Ivo Nunes', a, l.NORTE);
      const noCentro = await l.candidato('Ivo Nunes', a, l.CENTRO);
      expect(await l.pedido((await criar({ nome: 'Ivo Nunes', telefone: a })).id)).toMatchObject({ quem: 'cliente', cliente_id: null, candidato_id: noCentro });
      expect(await l.pedido((await criar({ nome: 'Ivo Nunes', quem: 'candidato', quer: 'copia', telefone: a }, l.paulo, l.NORTE)).id)).toMatchObject({ candidato_id: naNorte });
      const c = await l.cliente('Ana Rios', b);
      expect(await l.pedido((await criar({ nome: 'Ana Rios', quem: 'candidato', telefone: b })).id)).toMatchObject({ quem: 'candidato', cliente_id: c, candidato_id: null });
      // Outra pessoa não se liga a cadastro nenhum, e o número da outra empresa não é daqui.
      expect((await criar({ nome: 'Ana Rios', quem: 'outra', telefone: b })).achou).toBe(false);
      const deLa = celular();
      await l.cliente('Vera Lins', deLa, l.OUTRA);
      expect((await criar({ nome: 'Vera Lins', telefone: deLa })).achou).toBe(false);
    });

    it('quem trabalhou na loja: o presidente escolhe na lista; o gerente, não; e o telefone de dois não liga nenhum', async () => {
      const fone = celular();
      const caio = await l.equipe('Caio Moura', l.CENTRO, { telefone: fone, saiu: true });
      const d = { nome: 'Caio Moura', quem: 'equipe', quer: 'copia', porOnde: 'loja' } as const;
      expect(await l.pedido((await criar({ ...d, colaboradorId: caio })).id)).toMatchObject({ colaborador_id: caio, cliente_id: null });
      await expect(criar({ ...d, quer: 'corrigir', colaboradorId: caio }, l.marina)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(criar({ ...d, quem: 'cliente', colaboradorId: caio })).rejects.toMatchObject(codigo('NAO_CABE'));
      await expect(criar({ ...d, quer: 'corrigir', colaboradorId: randomUUID() })).rejects.toMatchObject(codigo('CADASTRO_NAO_ENCONTRADO'));
      await expect(criar({ ...d, quer: 'corrigir', colaboradorId: l.vizinho.colaboradorId })).rejects.toMatchObject(codigo('CADASTRO_NAO_ENCONTRADO'));
      await l.equipe('Irmão do Caio', l.CENTRO, { telefone: fone });
      expect((await criar({ ...d, quer: 'corrigir', telefone: fone })).achou).toBe(false);
    });

    it('o mesmo diálogo enviado de novo guarda um pedido só, também ao mesmo tempo; com outros dados, ou de outra loja, é recusado', async () => {
      const d = novo({ nome: 'Noa Dias' });
      const a = await l.pedidos.criar(l.marina, l.CENTRO, d, HOJE);
      expect(await l.pedidos.criar(l.marina, l.CENTRO, d, HOJE)).toEqual(a);
      expect(await l.pedidos.criar(l.marina, l.CENTRO, { ...d, nome: '  Noa   Dias ' }, HOJE)).toEqual(a);
      await expect(l.pedidos.criar(l.marina, l.CENTRO, { ...d, quer: 'copia' }, HOJE)).rejects.toMatchObject(codigo('CHAVE_USADA'));
      await expect(l.pedidos.criar(l.marina, l.CENTRO, { ...d, nome: 'Outra' }, HOJE)).rejects.toMatchObject(codigo('CHAVE_USADA'));
      const daOutraLoja = await l.pedidos.criar(l.nilo, l.NORTE, d, HOJE).catch((e) => e.getResponse());
      expect(daOutraLoja).toEqual({ code: 'CHAVE_USADA', message: expect.any(String) });

      const e = novo({ nome: 'Noa Dias', quer: 'copia' });
      const r = await l.juntas(FILA(), ...Array.from({ length: 4 }, () => () => l.pedidos.criar(l.marina, l.CENTRO, e, HOJE)));
      expect(new Set(r.map((x) => (x.status === 'fulfilled' ? x.value.id : String(x.reason)))).size).toBe(1);
      expect((await l.q(`select count(*)::int as n from dados_pedido where chave = $1`, [e.chave]))[0].n).toBe(1);
      expect(await l.eventos((r[0] as any).value.id)).toHaveLength(1);
    });

    it('o número é um contador da empresa: juntos, saem seguidos, sem buraco nem repetição; a recusa não gasta número', async () => {
      await l.juntas(FILA(), ...['Um', 'Dois', 'Três', 'Quatro', 'Cinco'].map((nome) => () => criar({ nome: `Pessoa ${nome}` })));
      await expect(criar({ nome: 'Pessoa', dia: '2027-05-20' })).rejects.toMatchObject(codigo('DIA_INVALIDO'));
      await criar({ nome: 'Pessoa Seis' });
      const n = (await l.q(`select numero from dados_pedido where tenant_id = $1 order by numero`, [l.T])).map((x) => x.numero);
      expect(n).toEqual(Array.from({ length: n.length }, (_, i) => i + 1));
      // O da outra empresa começa do 1.
      expect((await l.pedidos.criar(l.vizinho, null, novo({ nome: 'Noa Dias' }), HOJE)).numero).toBe(1);
    });

    it('a pessoa com um pedido igual aberto: o presidente recebe qual é; o gerente, só que existe; juntos, um só entra', async () => {
      const fone = celular();
      await l.cliente('Edu Lopes', fone);
      const d = { nome: 'Edu Lopes', telefone: fone };
      const a = await criar(d);
      await expect(criar(d)).rejects.toMatchObject(codigo('JA_ABERTO', { id: a.id, numero: a.numero }));
      const doGerente = await criar(d, l.marina).catch((e) => e.getResponse());
      expect(doGerente).toEqual({ code: 'JA_ABERTO', message: expect.any(String) });
      // Outra coisa ela pode pedir; e a gravação de outro dia é outro pedido.
      await criar({ ...d, quer: 'copia' });
      const gravacao = { ...d, quer: 'gravacao', gravadoDia: '2027-05-15' } as const;
      const [x, y] = await l.juntas(FILA(), () => criar(gravacao), () => criar(gravacao));
      expect([x.status, y.status].sort()).toEqual(['fulfilled', 'rejected']);
      await criar({ ...gravacao, gravadoDia: '2027-05-16' });
      // Fechado o de antes, o mesmo pedido entra de novo.
      await l.pedidos.fechar(l.paulo, l.CENTRO, a.id, { versao: a.versao, como: 'desistiu' }, HOJE);
      expect((await criar(d)).achou).toBe(true);
    });

    it('os dias: nem amanhã, nem mais de um ano atrás; o dia, a hora e a câmera só na gravação', async () => {
      const grav = { quer: 'gravacao', gravadoDia: '2027-05-15' } as const;
      for (const [d, code] of [
        [{ dia: '2027-05-20' }, 'DIA_INVALIDO'], [{ dia: '2026-05-18' }, 'DIA_INVALIDO'], [{ gravadoDia: '2027-05-15' }, 'NAO_CABE'], [{ guardaDias: 30 }, 'NAO_CABE'],
        [{ quer: 'gravacao' }, 'FALTA_O_DIA'], [{ ...grav, gravadoDia: '2027-05-20' }, 'DIA_INVALIDO'], [{ ...grav, dia: '2027-05-14' }, 'DIA_INVALIDO'], [{ ...grav, gravadoAte: '21:00' }, 'FALTA_A_HORA'],
        [{ nome: ' x ' }, 'CORPO_INVALIDO'],
      ] as [Partial<PedidoNovo>, string][]) {
        await expect(criar(d)).rejects.toMatchObject(codigo(code));
      }
      const r = await criar({ ...grav, nome: 'Fabiana Luz', gravadoOnde: '  caixa  dois ', gravadoDe: '20:00' });
      expect(await l.pedido(r.id)).toMatchObject({ gravado_onde: 'caixa dois', gravado_de: '20:00:00', gravado_ate: null, guarda_dias: 30 });
    });

    it('com mais de uma loja, escolhe qual; a de outra empresa e a que a pessoa não vê não existem; o suporte não anota', async () => {
      await expect(criar({}, l.paulo, null)).rejects.toMatchObject(codigo('ESCOLHA_A_LOJA'));
      expect(await l.pedido((await criar({ nome: 'Gil Reis', lojaId: l.NORTE }, l.paulo, null)).id)).toMatchObject({ unidade_id: l.NORTE });
      await expect(criar({ lojaId: l.DA_OUTRA }, l.paulo, null)).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
      await expect(criar({ lojaId: l.NORTE }, l.marina)).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
      await expect(criar({}, l.suporte)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
    });
  });

  describe('o que se faz no pedido aberto', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());
    afterEach(() => l.limpar());

    /** Um pedido novo do Centro, com o cadastro da pessoa quando `ligado`. */
    const aberto = async (d: Partial<PedidoNovo> = {}, ligado = true) => {
      const telefone = celular();
      if (ligado) await l.cliente(d.nome ?? 'Bruna Teles', telefone);
      return { ...(await l.pedidos.criar(l.paulo, l.CENTRO, novo({ dia: '2027-05-12', ...(ligado ? { telefone } : {}), ...d }), HOJE)), telefone };
    };
    const gravacao = (d: Partial<PedidoNovo> = {}) => aberto({ nome: 'Fabiana Luz', quer: 'gravacao', dia: '2027-05-16', gravadoDia: '2027-05-15', guardaDias: 30, ...d }, false);
    const LINHA = (id: string): [string, unknown[]] => ['select 1 from dados_pedido where id = $1 for update', [id]];
    const quantos = async (id: string, tipo: string) => (await l.eventos(id)).filter((e) => e.tipo === tipo).length;

    it('ligar o cadastro: pelo telefone ou pela pessoa da lista; trocar o errado fecha o código que esperava resposta', async () => {
      const p = await aberto({}, false);
      const [a, b] = [celular(), celular()];
      const [ca, cb] = [await l.cliente('Bruna Teles', a), await l.cliente('Bruna Teles', b)];
      const ligar = (d: any, id = p.id, u = l.paulo) => l.pedidos.ligar(u, l.CENTRO, id, d, HOJE);
      await expect(ligar({ versao: 1, telefone: celular() })).rejects.toMatchObject(codigo('CADASTRO_NAO_ENCONTRADO'));
      for (const d of [{ versao: 1 }, { versao: 1, telefone: a, colaboradorId: randomUUID() }, { versao: 1, colaboradorId: randomUUID() }]) await expect(ligar(d)).rejects.toMatchObject(codigo('ESCOLHA_O_CADASTRO'));
      await expect(ligar({ versao: 1, telefone: a }, p.id, l.marina)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));

      expect(await ligar({ versao: 1, telefone: a })).toEqual({ id: p.id, numero: p.numero, versao: 2 });
      expect(await ligar({ versao: 1, telefone: a })).toMatchObject({ versao: 2 });
      expect(await l.pedido(p.id)).toMatchObject({ cliente_id: ca });
      await expect(ligar({ versao: 1, telefone: b })).rejects.toMatchObject(codigo('MUDOU', { versao: 2 }));

      await l.quemE.mandar(l.paulo, l.CENTRO, p.id, 2, HOJE);
      const doAntigo = l.mandadas[0].codigo;
      expect(await ligar({ versao: 2, telefone: b })).toMatchObject({ versao: 3 });
      expect(await l.pedido(p.id)).toMatchObject({ cliente_id: cb });
      await expect(l.quemE.conferir(l.paulo, l.CENTRO, p.id, doAntigo, HOJE)).rejects.toMatchObject(codigo('SEM_CODIGO'));
      expect((await l.trilha(p.id)).filter((t) => t.acao === 'dados.cadastro').map((t) => t.detalhe.trocou)).toEqual([false, true]);

      // Conferido pelo código no telefone daquele cadastro, ele não se troca mais.
      await conferirPeloCodigo(l, p.id, HOJE);
      await expect(ligar({ versao: 4, telefone: a })).rejects.toMatchObject(codigo('NAO_CABE'));
      // E o cadastro de quem já tem um pedido igual aberto não entra em outro.
      const outro = await aberto({ nome: 'Outra Bruna' }, false);
      await expect(ligar({ versao: 1, telefone: b }, outro.id)).rejects.toMatchObject(codigo('JA_ABERTO', { id: p.id, numero: p.numero }));
    });

    it('o documento visto na loja: quem viu e o dia; quem não bateu segue sem conferir', async () => {
      const p = await aberto({ quer: 'copia' });
      const ver = (d: any, u = l.marina, loja: string | null = l.CENTRO) => l.pedidos.documento(u, loja, p.id, { versao: 1, ehEla: true, dia: '2027-05-19', ...d }, HOJE);
      await expect(ver({}, l.nilo, l.NORTE)).rejects.toMatchObject(codigo('PEDIDO_NAO_ENCONTRADO'));
      await expect(ver({}, l.suporte, null)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
      for (const dia of ['2027-05-11', '2027-05-20']) await expect(ver({ dia })).rejects.toMatchObject(codigo('DIA_INVALIDO'));

      // Anotado na quarta, do que aconteceu na terça: vale o dia que a pessoa escolheu.
      const naTerca = { ehEla: false, dia: '2027-05-18' };
      expect(await ver(naTerca)).toMatchObject({ versao: 2 });
      expect(await l.pedido(p.id)).toMatchObject({ prova: null, prova_recusada_dia: '2027-05-18' });
      expect((await l.leitura.abrir(l.paulo, null, p.id, HOJE)).quemE.texto).toMatch(/^Em terça, 18\/05, o documento não bateu,/);
      expect(await ver(naTerca)).toMatchObject({ versao: 2 });
      await expect(ver({})).rejects.toMatchObject(codigo('MUDOU', { versao: 2 }));

      const r = await l.juntas(LINHA(p.id), () => ver({ versao: 2 }), () => ver({ versao: 2 }));
      expect(r.map((x) => (x.status === 'fulfilled' ? x.value.versao : x.reason))).toEqual([3, 3]);
      expect(await l.pedido(p.id)).toMatchObject({ prova: 'documento', prova_por: l.marina.colaboradorId, prova_por_nome: 'Marina Alves', prova_recusada_dia: null });
      expect(await quantos(p.id, 'conferiu')).toBe(1);
      // Outra pessoa, na mesma versão, não é a repetição da primeira.
      await expect(ver({ versao: 2 }, l.paulo)).rejects.toMatchObject(codigo('MUDOU'));
      await expect(ver({ versao: 3 }, l.paulo)).rejects.toMatchObject(codigo('JA_CONFERIDO'));
      const g = await gravacao();
      await expect(l.pedidos.documento(l.marina, l.CENTRO, g.id, { versao: 1, ehEla: true, dia: '2027-05-19' }, HOJE)).rejects.toMatchObject(codigo('NAO_CABE'));
    });

    it('separar a gravação: onde ficou e o dia, até o dia em que o gravador apaga; duas vezes vale uma', async () => {
      const p = await gravacao();
      const separei = (d: any, u = l.marina, quando = HOJE) => l.pedidos.separei(u, l.CENTRO, p.id, { versao: 1, onde: 'pendrive', dia: '2027-05-18', ...d }, quando);
      await expect(separei({ dia: '2027-05-14' })).rejects.toMatchObject(codigo('DIA_INVALIDO'));
      await expect(separei({ dia: '2027-05-20' })).rejects.toMatchObject(codigo('DIA_INVALIDO'));
      await expect(separei({ dia: '2027-06-15' }, l.marina, em('2027-06-20', '10:00'))).rejects.toMatchObject(codigo('DIA_INVALIDO'));
      const r = await l.juntas(LINHA(p.id), () => separei({}), () => separei({}));
      expect(r.map((x) => (x.status === 'fulfilled' ? x.value.versao : x.reason))).toEqual([2, 2]);
      expect(await l.pedido(p.id)).toMatchObject({ separado_onde: 'pendrive', separado_por_nome: 'Marina Alves' });
      await expect(separei({ versao: 2, onde: 'computador' })).rejects.toMatchObject(codigo('JA_SEPARADA'));
      await expect(l.pedidos.separei(l.marina, l.CENTRO, (await aberto()).id, { versao: 1, onde: 'pendrive', dia: '2027-05-18' }, HOJE)).rejects.toMatchObject(codigo('NAO_CABE'));
    });

    it('lembrar a gerência: só o presidente, enquanto falta a parte dela, e uma vez por hora', async () => {
      const p = await gravacao();
      const lembrar = (versao: number, u = l.paulo) => l.pedidos.lembrar(u, l.CENTRO, p.id, versao, HOJE);
      await expect(lembrar(1, l.marina)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      expect(await lembrar(1)).toMatchObject({ versao: 2 });
      expect(await lembrar(1)).toMatchObject({ versao: 2 });
      await expect(lembrar(2)).rejects.toMatchObject(codigo('JA_LEMBREI'));
      await l.q(`update dados_pedido set lembrar_em = now() - interval '61 minutes' where id = $1`, [p.id]);
      expect(await lembrar(2)).toMatchObject({ versao: 3 });
      await l.pedidos.separei(l.marina, l.CENTRO, p.id, { versao: 3, onde: 'computador', dia: '2027-05-18' }, HOJE);
      await expect(lembrar(4)).rejects.toMatchObject(codigo('NAO_CABE'));
    });

    it('fechar: só como cabe; o que tem botão próprio não se fecha como respondido', async () => {
      const fechar = (id: string, versao: number, como: any, nome?: string, u = l.paulo) => l.pedidos.fechar(u, l.CENTRO, id, { versao, como, ...(nome ? { nome } : {}) }, HOJE);
      const p = await aberto();
      await expect(fechar(p.id, 1, 'desistiu', undefined, l.marina)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(fechar(p.id, 1, 'respondido')).rejects.toMatchObject(codigo('NAO_CABE'));
      await expect(fechar(p.id, 1, 'corrigido')).rejects.toMatchObject(codigo('FALTA_CONFERIR'));
      await expect(fechar(p.id, 1, 'nao_era', 'Outro Nome')).rejects.toMatchObject(codigo('NAO_CABE'));
      await l.quemE.mandar(l.paulo, l.CENTRO, p.id, 1, HOJE);
      expect(await fechar(p.id, 1, 'nao_era')).toMatchObject({ versao: 2 });
      expect(await fechar(p.id, 1, 'nao_era')).toMatchObject({ versao: 2 });
      expect(await l.pedido(p.id)).toMatchObject({ desfecho: 'nao_era', feito_por_nome: 'Paulo Reis' });
      expect((await l.q(`select count(*)::int as n from dados_codigo where pedido_id = $1 and usado_em is null and encerrado_em is null`, [p.id]))[0].n).toBe(0);
      await expect(fechar(p.id, 2, 'desistiu')).rejects.toMatchObject(codigo('JA_FEITO'));
      for (const acao of [() => l.quemE.mandar(l.paulo, l.CENTRO, p.id, 2, HOJE), () => l.pedidos.lembrar(l.paulo, l.CENTRO, p.id, 2, HOJE)]) await expect(acao()).rejects.toMatchObject(codigo('JA_FEITO'));

      const sem = await aberto({}, false);
      expect(await fechar(sem.id, 1, 'respondido')).toMatchObject({ versao: 2 });
      const g = await gravacao();
      expect(await fechar(g.id, 1, 'gravacao_apagou')).toMatchObject({ versao: 2 });
    });

    it('"já corrigi" com o nome certo muda o cadastro e a ficha; o de quem trabalha na loja, não', async () => {
      const p = await aberto({ nome: 'Bruna Telles', quer: 'corrigir' });
      await conferirPeloCodigo(l, p.id, HOJE);
      const corrigir = (id: string, nome: string, versao = 2) => l.pedidos.fechar(l.paulo, l.CENTRO, id, { versao, como: 'corrigido', nome }, HOJE);
      await corrigir(p.id, '  Bruna   Teles ');
      const { cliente_id: id, nome, desfecho } = await l.pedido(p.id);
      expect([nome, desfecho]).toEqual(['Bruna Teles', 'corrigido']);
      expect((await l.q(`select nome, atualizado_em > criado_em as mudou from cliente where id = $1`, [id]))[0]).toEqual({ nome: 'Bruna Teles', mudou: true });

      const fone = celular();
      const ficha = await l.candidato('Talita Sousa', fone, l.CENTRO);
      const t = await aberto({ nome: 'Talita Sousa', quem: 'candidato', quer: 'corrigir', telefone: fone }, false);
      await conferirPeloCodigo(l, t.id, HOJE);
      await corrigir(t.id, 'Talita Souza');
      expect((await l.q(`select nome from candidato where id = $1`, [ficha]))[0].nome).toBe('Talita Souza');

      const caio = await l.equipe('Caio Mora', l.CENTRO, { telefone: celular() });
      const c = await aberto({ nome: 'Caio Moura', quem: 'equipe', quer: 'corrigir', colaboradorId: caio }, false);
      await l.pedidos.documento(l.paulo, l.CENTRO, c.id, { versao: 1, ehEla: true, dia: '2027-05-19' }, HOJE);
      await expect(corrigir(c.id, 'Caio Moura')).rejects.toMatchObject(codigo('NAO_CABE'));
      expect(await l.pedido(c.id)).toMatchObject({ feito_em: null, versao: 2 });
      await l.pedidos.fechar(l.paulo, l.CENTRO, c.id, { versao: 2, como: 'corrigido' }, HOJE);
      expect((await l.q(`select nome from colaborador where id = $1`, [caio]))[0].nome).toBe('Caio Mora');
    });

    it('o feriado que a loja marcou puxa o dia seguro dela, e só o dela', async () => {
      const [centro, norte] = [await aberto(), await l.pedidos.criar(l.paulo, l.NORTE, novo({ nome: 'Gil Reis', dia: '2027-05-12' }), HOJE)];
      const seguro = async (id: string) => (await l.leitura.abrir(l.paulo, null, id, HOJE)).prazo[2].valor;
      expect([await seguro(centro.id), await seguro(norte.id)]).toEqual(['sexta, 21/05', 'sexta, 21/05']);
      await insere(l.pool, 'dia_especial', { tenant_id: l.T, unidade_id: l.CENTRO, data: '2027-05-21', tipo: 'feriado', nome: 'Aniversário da cidade' });
      expect([await seguro(centro.id), await seguro(norte.id)]).toEqual(['quinta, 20/05', 'sexta, 21/05']);
    });

    it('com a separação por empresa ligada no banco, o caminho inteiro anda igual', async () => {
      const b = l.comBarreira;
      const telefone = celular();
      await l.cliente('Bruna Teles', telefone);
      await comEmpresaNoBanco(l.T, async () => {
        const p = await b.pedidos.criar(l.marina, l.CENTRO, novo({ telefone, dia: '2027-05-18' }), HOJE);
        await b.quemE.mandar(l.paulo, l.CENTRO, p.id, 1, HOJE);
        await expect(b.quemE.conferir(l.marina, l.CENTRO, p.id, '000000', HOJE)).rejects.toMatchObject(codigo('CODIGO_ERRADO'));
        expect(await b.quemE.conferir(l.marina, l.CENTRO, p.id, l.mandadas[0].codigo, HOJE)).toMatchObject({ versao: 2 });
        expect(await b.pedidos.fechar(l.paulo, l.CENTRO, p.id, { versao: 2, como: 'desistiu' }, HOJE)).toMatchObject({ versao: 3 });
        const g = await b.pedidos.criar(l.marina, l.CENTRO, novo({ nome: 'Fabiana Luz', quer: 'gravacao', gravadoDia: '2027-05-15' }), HOJE);
        await b.pedidos.lembrar(l.paulo, l.CENTRO, g.id, 1, HOJE);
        expect(await b.pedidos.separei(l.marina, l.CENTRO, g.id, { versao: 2, onde: 'computador', dia: '2027-05-18' }, HOJE)).toMatchObject({ versao: 3 });
        const c = await b.pedidos.criar(l.marina, l.CENTRO, novo({ nome: 'Rosa Pires', quer: 'copia' }), HOJE);
        await b.pedidos.documento(l.marina, l.CENTRO, c.id, { versao: 1, ehEla: true, dia: '2027-05-19' }, HOJE);
      });
    });
  });
}
