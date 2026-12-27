import { doPrototipoDaSeguranca } from '../../common/prototipo-da-seguranca.teste-spec';
import { DesperdicioService } from '../desperdicio/desperdicio.service';
import { abrirOCardapio, recusa } from '../cardapio/avisos-do-cardapio.teste-spec';
import { lerPelaPorta } from '../cozinha/dto/cozinha.dto';
import { PrazoDaEtiquetaDto } from './dto/prazo-da-etiqueta.dto';
import { EtiquetaValidadeService } from './etiqueta-validade.service';
import { PrazosDaEtiquetaService } from './prazos-da-etiqueta.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PRAZO DA ETIQUETA CONTRA O MÁXIMO DO ESTADO (SA-7), com Postgres: as sete etiquetas do protótipo nas duas lojas, a troca que a pessoa
// confirma e o que não muda — a geração continua igual, e o que já está colado também.

const url = process.env.TEST_PG_URL;
const d = url ? describe : describe.skip;

const TIPO: Record<string, string> = { pronto: 'pronta', maionese: 'maionese', moida: 'moida', verdura: 'verdura', doce: 'doce' };

d('o prazo da etiqueta (Postgres)', () => {
  jest.setTimeout(60_000);
  let c: ReturnType<typeof abrirOCardapio>;
  let prazos: PrazosDaEtiquetaService;
  let etiquetas: EtiquetaValidadeService;
  beforeAll(() => {
    c = abrirOCardapio(url as string);
    prazos = new PrazosDaEtiquetaService(c.db, c.auditoria);
    etiquetas = new EtiquetaValidadeService(c.db, c.auditoria, { emit: () => true } as any, new DesperdicioService(c.db));
  });
  afterAll(() => c.fechar());

  /** O produto que controla a validade, com os dois prazos e o que já se disse da etiqueta dele. */
  const produto = (t: string, nome: string, o: { fechado?: number | null; aberto?: number | null; antigo?: number | null; etiqueta?: unknown; ficha?: string; item?: string; controla?: boolean } = {}) =>
    c.id(
      `insert into produto (tenant_id, nome, controla_validade, validade_fechado_dias, validade_aberto_dias, validade_dias, etiqueta, ficha_id, item_id)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9) returning id`,
      [t, nome, o.controla ?? true, o.fechado ?? null, o.aberto ?? null, o.antigo ?? null, o.etiqueta ? JSON.stringify(o.etiqueta) : null, o.ficha ?? null, o.item ?? null],
    );
  const gravado = async (tabela: 'produto' | 'ficha_tecnica', id: string) =>
    (await c.q(`select etiqueta, validade_aberto_dias as aberto, ${tabela === 'produto' ? 'validade_fechado_dias' : 'validade_dias'} as fechado, updated_at > created_at as mudou from ${tabela} where id = $1`, [id]))[0];
  const mudar = (u: any, loja: string | null, fonte: 'produto' | 'ficha', id: string, corpo: Record<string, unknown>) => prazos.mudar(u, loja, fonte, id, lerPelaPorta(PrazoDaEtiquetaDto, corpo));
  const de = (tela: any, nome: string, uso = 'fechado') => tela.prazos.find((p: any) => p.nome === nome && p.uso === uso);

  describe('as sete etiquetas do protótipo', () => {
    const P = doPrototipoDaSeguranca();
    let e: Awaited<ReturnType<ReturnType<typeof abrirOCardapio>['empresa']>>;
    let centro: string;
    let norte: string;
    beforeAll(async () => {
      c.agora('2027-02-02 10:00');
      e = await c.empresa([
        { nome: 'Loja Centro', uf: 'RJ' },
        { nome: 'Loja Norte', uf: 'SP' },
      ]);
      [centro, norte] = e.lojas;
      for (const [nome, dias, tipo] of P.etiquetas) await produto(e.t, nome, { fechado: dias, etiqueta: { tipo: TIPO[tipo] } });
    });

    it('no Rio, todas dentro do prazo nacional; em São Paulo, cinco pedem a troca, com o número do desenho', async () => {
      const rio = await prazos.ler(e.t, centro);
      expect(rio.faixa).toMatchObject({ tom: 'ok', texto: 'As 7 estão dentro do prazo nacional, de até 5 dias.', aviso: null, fontes: ['RDC 216/2004, da Anvisa, item 4.8.17'] });
      expect(rio.prazos.filter((p) => p.pedeAtencao)).toEqual([]);
      const sp = await prazos.ler(e.t, norte);
      expect(sp.faixa).toMatchObject({ tom: 'atencao', texto: '5 de 7 saem com prazo maior do que São Paulo deixa.', aviso: null, fontes: ['Portaria CVS 3/2026, de São Paulo, art. 44, II, página 13'] });
      const pedem = new Map(P.acima('norte').map((x: any) => [x[0], P.maxE(x[2], 'norte')]));
      expect(new Map(sp.prazos.filter((p) => p.pedeAtencao).map((p) => [p.nome, p.mudarPara]))).toEqual(pedem);
      // Quem pede atenção vem primeiro.
      expect(sp.prazos.map((p) => p.pedeAtencao)).toEqual([true, true, true, true, true, false, false]);
      expect(de(sp, 'Arroz cozido')).toMatchObject({ fonte: 'produto', texto: 'Hoje, 5 dias. O máximo é 3.', maximo: 'O máximo em São Paulo, a até 4 °C', mudarPara: 3 });
      expect([sp.variasLojas, sp.avisarAoImprimir, sp.dicaDaTroca]).toEqual([true, true, expect.stringContaining('As que já estão coladas não mudam.')]);
    });

    it('em "Todas as lojas", vale o prazo de quem tem a regra do próprio estado', async () => {
      expect((await prazos.ler(e.t, null)).faixa.texto).toBe('5 de 7 saem com prazo maior do que São Paulo deixa.');
      c.agora('2027-01-19 10:40');
      expect((await prazos.ler(e.t, null)).faixa.texto).toBe('5 de 7 passam do prazo de São Paulo a partir de 01/02.');
      expect((await prazos.ler(e.t, centro)).faixa.texto).toBe('As 7 estão dentro do prazo nacional, de até 5 dias.');
      c.agora('2027-02-02 10:00');
    });

    it('"Mudar para 3": as próximas saem com 3 dias, nas duas lojas, e a que já estava colada continua como estava', async () => {
      const arroz = de(await prazos.ler(e.t, norte), 'Arroz cozido').id;
      const gerar = (loja: string) => etiquetas.criar(e.t, e.marina.colaboradorId, { produtoId: arroz, fabricacao: '2027-02-02' }, loja);
      await gerar(norte);
      const [colada] = await c.q(`select id from etiqueta_validade where tenant_id = $1 and produto_id = $2`, [e.t, arroz]);
      const validadeDe = async (id: string) => (await c.q(`select validade::text as v from etiqueta_validade where id = $1`, [id]))[0].v;
      expect(await validadeDe(colada.id)).toBe('2027-02-07');
      c.trilha.length = 0;
      const depois = await mudar(e.marina, norte, 'produto', arroz, { uso: 'fechado', de: 5, para: 3 });
      expect(de(depois, 'Arroz cozido')).toMatchObject({ dias: 3, situacao: 'dentro', pedeAtencao: false, mudarPara: null, texto: 'Hoje, 3 dias. O máximo é 3.' });
      expect(depois.faixa.texto).toBe('4 de 7 saem com prazo maior do que São Paulo deixa.');
      expect(await gravado('produto', arroz)).toEqual({ etiqueta: { tipo: 'pronta', fabricante: { fechado: null, aberto: null } }, fechado: 3, aberto: null, mudou: true });
      expect(await validadeDe(colada.id)).toBe('2027-02-07');
      await gerar(centro);
      expect((await c.q(`select validade::text as v from etiqueta_validade where produto_id = $1 and id <> $2`, [arroz, colada.id])).map((x) => x.v)).toEqual(['2027-02-05']);
      expect(c.trilha.filter((x) => x.acao === 'mudou_prazo_da_etiqueta')).toEqual([
        expect.objectContaining({
          naTransacao: true,
          atorId: e.marina.colaboradorId,
          unidadeId: norte,
          entidadeTipo: 'produto',
          entidadeId: arroz,
          detalhe: { nome: 'Arroz cozido', uso: 'fechado', dias: { antes: 5, depois: 3 } },
        }),
      ]);
    });

    it('gerar com prazo acima do máximo nunca é recusado', async () => {
      const molho = de(await prazos.ler(e.t, norte), 'Molho branco');
      expect(molho.aviso).toBe('Esta etiqueta sai com 5 dias. O máximo de São Paulo para comida pronta é de 3 dias.');
      await expect(etiquetas.criar(e.t, e.marina.colaboradorId, { produtoId: molho.id }, norte)).resolves.toBeTruthy();
    });
  });

  describe('o cadastro', () => {
    it('os dois prazos, o antigo, a ficha técnica, o comprado pronto e quem fica de fora', async () => {
      c.agora('2027-02-02 10:00');
      const e = await c.empresa([{ nome: 'Loja Norte', uf: 'SP' }]);
      const ketchup = await e.insumo('Ketchup 5 kg');
      const doceria = await e.ficha('Doce de leite da casa', []);
      await c.q(`update ficha_tecnica set validade_dias = 6, validade_aberto_dias = 2 where id = $1`, [doceria]);
      const parada = await e.ficha('Ficha parada', []);
      await c.q(`update ficha_tecnica set validade_dias = 9, ativo = false where id = $1`, [parada]);
      const feito = await e.insumo('Molho da casa');
      await e.feitoNaLoja(feito, doceria);
      await produto(e.t, 'Ketchup', { fechado: 180, aberto: 10, item: ketchup });
      await produto(e.t, 'Molho da casa no pote', { fechado: 10, item: feito });
      await produto(e.t, 'Prazo antigo', { antigo: 8 });
      await produto(e.t, 'Sem prazo');
      await produto(e.t, 'Não controla', { fechado: 9, controla: false });
      const tela = await prazos.ler(e.t, e.lojas[0]);
      expect(tela.prazos.map((p) => [p.nome, p.fonte, p.uso, p.dias, p.situacao])).toEqual([
        // O que o nome lembra ainda não conta: "doce de leite" compara com a comida pronta e a tela sugere o tipo.
        ['Doce de leite da casa', 'ficha', 'fechado', 6, 'passou'],
        ['Ketchup', 'produto', 'aberto', 10, 'passou'],
        ['Molho da casa no pote', 'produto', 'fechado', 10, 'passou'],
        ['Prazo antigo', 'produto', 'fechado', 8, 'passou'],
        ['Doce de leite da casa', 'ficha', 'aberto', 2, 'dentro'],
        ['Ketchup', 'produto', 'fechado', 180, 'fabricante'],
      ]);
      expect([tela.variasLojas, de(tela, 'Doce de leite da casa').sugestao]).toEqual([false, { tipo: 'doce', texto: 'Parece doce ou sobremesa.', passa: true }]);
      // O prazo antigo muda no campo que a geração lê primeiro; a ficha, no dela.
      const antigo = de(tela, 'Prazo antigo').id;
      await mudar(e.marina, e.lojas[0], 'produto', antigo, { uso: 'fechado', de: 8, para: 3 });
      expect((await c.q(`select validade_fechado_dias as novo, validade_dias as antigo from produto where id = $1`, [antigo]))[0]).toEqual({ novo: 3, antigo: 8 });
      await mudar(e.marina, e.lojas[0], 'ficha', doceria, { uso: 'fechado', de: 6, para: 3 });
      expect(await gravado('ficha_tecnica', doceria)).toMatchObject({ fechado: 3, aberto: 2, etiqueta: null });
      expect(c.trilha.at(-1)).toMatchObject({ entidadeTipo: 'ficha_tecnica', entidadeId: doceria });
    });

    it('escolher o tipo refaz a conta dos dois prazos; "é do fabricante" vale para o número daquela hora', async () => {
      c.agora('2027-02-02 10:00');
      const e = await c.empresa([{ nome: 'Loja Norte', uf: 'SP' }]);
      const id = await produto(e.t, 'Maionese da casa', { fechado: 3, aberto: 3 });
      const loja = e.lojas[0];
      let tela = await prazos.ler(e.t, loja);
      expect([de(tela, 'Maionese da casa').situacao, de(tela, 'Maionese da casa').sugestao]).toEqual(['dentro', { tipo: 'maionese', texto: 'Parece maionese da casa. Nesse tipo, o máximo é 2.', passa: true }]);
      tela = await mudar(e.marina, loja, 'produto', id, { tipo: 'maionese' });
      expect(tela.prazos.map((p) => [p.uso, p.tipo, p.situacao, p.mudarPara, p.sugestao])).toEqual([
        ['fechado', 'maionese', 'passou', 2, null],
        ['aberto', 'maionese', 'passou', 2, null],
      ]);
      tela = await mudar(e.marina, loja, 'produto', id, { uso: 'aberto', de: 3, fabricante: true });
      expect(tela.prazos.map((p) => [p.uso, p.situacao])).toEqual([
        ['fechado', 'passou'],
        ['aberto', 'fabricante'],
      ]);
      expect((await gravado('produto', id)).etiqueta).toEqual({ tipo: 'maionese', fabricante: { fechado: null, aberto: 3 } });
      // O cadastro muda o número: a resposta era para o de antes, e a conta volta.
      await e.mudarPrato(id, { validadeAbertoDias: 4 });
      expect(de(await prazos.ler(e.t, loja), 'Maionese da casa', 'aberto')).toMatchObject({ situacao: 'passou', mudarPara: 2 });
      await mudar(e.marina, loja, 'produto', id, { uso: 'aberto', de: 4, fabricante: true });
      tela = await mudar(e.marina, loja, 'produto', id, { uso: 'aberto', de: 4, fabricante: false });
      expect(de(tela, 'Maionese da casa', 'aberto').situacao).toBe('passou');
      // Mudar o prazo apaga a resposta do fabricante daquele uso, e tirar o tipo volta ao vazio de antes.
      await mudar(e.marina, loja, 'produto', id, { uso: 'aberto', de: 4, para: 2 });
      await mudar(e.marina, loja, 'produto', id, { tipo: null });
      expect((await gravado('produto', id)).etiqueta).toBeNull();
      expect(c.trilha.filter((x) => x.entidadeId === id && x.acao === 'mudou_prazo_da_etiqueta').map((x) => x.detalhe)).toEqual([
        { nome: 'Maionese da casa', tipo: { antes: null, depois: 'maionese' } },
        { nome: 'Maionese da casa', uso: 'aberto', dias: { antes: 3, depois: 3 }, fabricante: true },
        { nome: 'Maionese da casa', uso: 'aberto', dias: { antes: 4, depois: 4 }, fabricante: true },
        { nome: 'Maionese da casa', uso: 'aberto', dias: { antes: 4, depois: 4 }, fabricante: false },
        { nome: 'Maionese da casa', uso: 'aberto', dias: { antes: 4, depois: 2 } },
        { nome: 'Maionese da casa', tipo: { antes: 'maionese', depois: null } },
      ]);
    });
  });

  describe('as recusas', () => {
    let e: Awaited<ReturnType<ReturnType<typeof abrirOCardapio>['empresa']>>;
    let id: string;
    beforeAll(async () => {
      c.agora('2027-02-02 10:00');
      e = await c.empresa([{ nome: 'Loja Norte', uf: 'SP' }]);
      id = await produto(e.t, 'Molho branco', { fechado: 5 });
    });
    const intacto = async () => expect(await gravado('produto', id)).toEqual({ etiqueta: null, fechado: 5, aberto: null, mudou: false });

    it('o número que a tela leu tem de ser o de agora, e o novo, o que o Regem propõe', async () => {
      const loja = e.lojas[0];
      expect(await recusa(mudar(e.marina, loja, 'produto', id, { uso: 'fechado', de: 7, para: 3 }))).toMatchObject({ status: 409, code: 'PRAZO_MUDOU', message: 'O prazo de "Molho branco" mudou enquanto você olhava: agora são 5 dias. Confira e tente de novo.', details: { dias: 5 } });
      expect(await recusa(mudar(e.marina, loja, 'produto', id, { uso: 'aberto', de: 2, fabricante: true }))).toMatchObject({ status: 409, code: 'PRAZO_MUDOU', message: 'O prazo de "Molho branco" foi tirado do cadastro enquanto você olhava.' });
      // Esta porta só leva ao máximo: não é outro lugar de cadastrar prazo, nem para mais nem para menos.
      for (const para of [2, 4, 9]) expect(await recusa(mudar(e.marina, loja, 'produto', id, { uso: 'fechado', de: 5, para }))).toMatchObject({ status: 409, code: 'MAXIMO_MUDOU', message: 'O máximo para "Molho branco" agora é de 3 dias. Confira e tente de novo.', details: { mudarPara: 3 } });
      await intacto();
    });

    it('uma mudança por vez, com os campos dela e nenhum a mais', async () => {
      const corpos: Record<string, unknown>[] = [
        {},
        { uso: 'fechado', de: 5 },
        { uso: 'fechado', para: 3 },
        { de: 5, para: 3 },
        { uso: 'fechado', de: 5, para: 3, fabricante: true },
        { tipo: 'doce', uso: 'fechado', de: 5 },
        { tipo: 'sopa' },
        { uso: 'meio', de: 5, para: 3 },
        { uso: 'fechado', de: '5', para: 3 },
        { uso: 'fechado', de: 5, para: 2.5 },
        { uso: 'fechado', de: 5, para: null },
        { uso: 'fechado', de: 5, fabricante: 'sim' },
        { uso: 'fechado', de: 5, para: 3, validade: 9 },
      ];
      for (const corpo of corpos) {
        const r = await recusa((async () => mudar(e.marina, e.lojas[0], 'produto', id, corpo))());
        expect([corpo, r.status]).toEqual([corpo, 400]);
      }
      await intacto();
    });

    it('outra empresa não vê nem muda; o produto que saiu da lista diz por quê', async () => {
      const outra = await c.empresa([{ nome: 'Outra loja', uf: 'SP' }]);
      expect((await prazos.ler(outra.t, null)).prazos).toEqual([]);
      expect((await prazos.ler(outra.t, null)).faixa).toMatchObject({ tom: 'neutro', texto: 'Nenhum prazo cadastrado para conferir.', fontes: [] });
      expect(await recusa(mudar(outra.marina, null, 'produto', id, { uso: 'fechado', de: 5, para: 3 }))).toMatchObject({ status: 404, code: 'FONTE_NAO_ENCONTRADA', message: 'Produto não encontrado.' });
      expect(await recusa(mudar(e.marina, null, 'ficha', id, { tipo: 'doce' }))).toMatchObject({ status: 404, message: 'Ficha técnica não encontrada.' });
      const saiu = await produto(e.t, 'Saiu da lista', { fechado: 5, controla: false });
      expect(await recusa(mudar(e.marina, null, 'produto', saiu, { uso: 'fechado', de: 5, para: 3 }))).toMatchObject({ status: 409, code: 'FONTE_INDISPONIVEL' });
      await intacto();
    });

    it('duas pessoas no mesmo toque: uma muda, a outra fica sabendo', async () => {
      const novo = await produto(e.t, 'Purê', { fechado: 5 });
      const r = await Promise.allSettled([1, 2].map(() => mudar(e.marina, e.lojas[0], 'produto', novo, { uso: 'fechado', de: 5, para: 3 })));
      expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await gravado('produto', novo)).fechado).toBe(3);
    });
  });

  it('o ajuste da loja desliga só o aviso da hora de imprimir; a loja sem estado diz que não sabe', async () => {
    c.agora('2027-02-02 10:00');
    const e = await c.empresa([{ nome: 'Loja A', uf: 'SP' }, { nome: 'Loja B' }]);
    await produto(e.t, 'Molho branco', { fechado: 6 });
    await c.q(`insert into cozinha_config (id, tenant_id, unidade_id, avisar_etiqueta) values (gen_random_uuid(), $1, $2, false)`, [e.t, e.lojas[0]]);
    const [a, b, todas] = await Promise.all([e.lojas[0], e.lojas[1], null].map((l) => prazos.ler(e.t, l)));
    expect([a.avisarAoImprimir, b.avisarAoImprimir, todas.avisarAoImprimir]).toEqual([false, true, true]);
    expect(a.faixa.texto).toBe('1 de 1 sai com prazo maior do que São Paulo deixa.');
    expect(b.faixa).toMatchObject({ aviso: 'Não sei o estado desta loja. Comparei com o prazo nacional.' });
    expect(de(b, 'Molho branco')).toMatchObject({ situacao: 'passou', mudarPara: 5, maximo: 'O máximo nacional, a até 4 °C' });
    await c.q(`insert into cozinha_config (id, tenant_id, unidade_id, avisar_etiqueta) values (gen_random_uuid(), $1, $2, false)`, [e.t, e.lojas[1]]);
    expect((await prazos.ler(e.t, null)).avisarAoImprimir).toBe(false);
  });
});
