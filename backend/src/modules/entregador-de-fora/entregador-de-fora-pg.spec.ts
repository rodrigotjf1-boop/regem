import { randomUUID } from 'node:crypto';
import { viagem } from './contas';
import { corridaDoPedido, pedidosQueVoltaram } from './corrida-do-pedido.leitura';
import {
  AGORA, aNoiteDoDesenho, as, avisoDele, bancada, depois, horaDe, MOTIVOS, PIN, PIN_ERRADO, recusado, recusaDele, semConexao, semResposta, type Bancada, type Rede,
} from './entregador-de-fora.semente.teste-spec';
import { casosDaLalamove } from './lalamove-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ENTREGADOR DE FORA NO POSTGRES, com todas as migrations da nuvem num banco só deste arquivo, e o iFood de mentira. A noite é a do protótipo. Os
// casos da Lalamove, o segundo serviço, estão em `lalamove-pg.teste-spec.ts` e correm aqui.
(process.env.TEST_PG_URL ? describe : describe.skip)('o entregador de fora (mig 656)', () => {
  jest.setTimeout(120_000);
  let b: Bancada;
  beforeAll(async () => {
    b = await bancada('pg');
  }, 400_000);
  afterAll(() => b?.fechar(), 60_000);
  beforeEach(() => {
    b.ele.limpar();
    b.s.mensagens.length = 0;
  });

  const de = (lista: any, numero: number) => lista.pedidos.find((p: any) => p.numero === String(numero));
  /** Uma loja sem ninguém da casa e com o serviço ligado: todo pedido pronto pede um de fora. */
  const semNinguem = async (): Promise<Rede> => {
    const r = await b.rede();
    await r.ligarIfood('c');
    await r.ligarIfood('n');
    return r;
  };
  /** O preço de agora de um pedido, pela porta da tela. */
  const precoDe = async (r: Rede, pedidoId: string, agora = AGORA) => {
    b.ele.agora = agora;
    const { lista } = await b.s.precos.pedir(r.presidente, null, { pedidoId }, agora);
    return lista.pedidos.find((p: any) => p.id === pedidoId)!.ofertas[0];
  };
  const corpoDe = (pedidoId: string, q: { precoId: string; centavos: number | null }, mais: Record<string, unknown> = {}) => ({ chave: randomUUID(), pedidoId, precoId: q.precoId, centavos: q.centavos, pin: PIN, ...mais });
  const chamar = async (r: Rede, pedidoId: string, agora = AGORA) => (await b.s.chamar.chamar(r.presidente, null, corpoDe(pedidoId, await precoDe(r, pedidoId, agora)), agora)).corrida;
  const ligacao = async (r: Rede) => (await b.s.porta.ligacao(r.t, r.lojas.c))!;
  /** Um aviso do iFood, pela mesma porta da leitura dele. */
  const avisar = async (r: Rede, externo: string, nome: string, em = AGORA, meta: Record<string, unknown> = {}, id?: string) => b.s.passos.aviso(await ligacao(r), avisoDele(externo, nome, em, meta, id), em);
  const externoDe = async (r: Rede, corrida: string): Promise<string> => (await r.corridas()).find((c) => c.id === corrida).externo_id;

  describe('quem da casa chega a tempo', () => {
    it('a noite do protótipo: as mesmas horas, as mesmas situações e os mesmos preços', async () => {
      const { r, p } = await aNoiteDoDesenho(b);
      const antes = await b.s.lista.ver(r.presidente, null, AGORA);
      expect(antes.casa.map((e) => [e.nome, e.situacao, horaDe(e.volta)])).toEqual([
        ['Bruno', 'faltou', null], ['Carlos', 'volta', '20:28'], ['Rita', 'volta', '20:41'], ['Léo', 'volta', '20:19'], ['Sara', 'faltou', null],
      ]);
      const daCasa = (numero: number) => [de(antes, numero).daCasa.nome, horaDe(de(antes, numero).daCasa.chega), de(antes, numero).daCasa.atrasoMin];
      expect([316, 318, 321, 322, 207, 209].map(daCasa)).toEqual([['Carlos', '20:37', 0], ['Rita', '20:50', 5], ['Rita', '20:52', 2], ['Rita', '21:07', 2], ['Léo', '20:31', 0], ['Léo', '20:53', 8]]);
      expect(Object.fromEntries(antes.pedidos.map((x) => [x.numero, x.situacao]))).toEqual({ 316: 'casa', 318: 'sem_preco', 321: 'sem_preco', 322: 'sem_preco', 207: 'casa', 209: 'sem_preco' });
      expect(b.ele.chamadas).toEqual([]); // ver a lista não pergunta nada a ninguém

      // O iFood da empresa está na Loja Centro: a Norte não tem o serviço, e o preço dela sai quando a ligação é a dela.
      const centro = await b.s.precos.pedir(r.presidente, null, {}, AGORA);
      expect([centro.perguntou, b.ele.chamadas.length, de(centro.lista, 209).situacao]).toEqual([3, 3, 'sem_preco']);
      expect(centro.lista.lojas.map((l) => [l.servico.ligado, l.servico.motivo])).toEqual([[true, null], [false, null]]);
      await r.ifoodNa('n');
      const { perguntou, lista } = await b.s.precos.pedir(r.presidente, null, {}, AGORA);
      // Nem o 316 (o Carlos chega a tempo, e falta receber) nem o 207 (o Léo chega a tempo) têm o preço pedido.
      expect([perguntou, b.ele.chamadas.length]).toEqual([1, 4]);
      expect(Object.fromEntries(lista.pedidos.map((x) => [x.numero, [x.situacao, x.ofertas[0]?.centavos ?? null, x.ofertas[0]?.ok ?? null, x.ofertas[0]?.cabe ?? null]]))).toEqual({
        318: ['fora', 1100, true, true], 209: ['fora', 890, true, true], 321: ['fora', 1150, true, true], 322: ['teto', 1890, true, false], 207: ['casa', null, null, null], 316: ['casa', null, null, null],
      });
      expect(lista.pedidos.map((x) => x.numero)).toEqual(['318', '209', '321', '322', '207', '316']);
      expect(horaDe(de(lista, 318).ofertas[0].chega)).toBe('20:29'); // 6 minutos até a loja e 9 de viagem
      expect(de(lista, 316)).toMatchObject({ receber: { centavos: 6240, forma: 'credito' }, falta: null });
      expect(lista.lojas.map((l) => [l.nome, l.gasto, l.resta])).toEqual([['Loja Centro', 0, 6000], ['Loja Norte', 0, 6000]]);

      // Nada do cliente na pergunta: só o ponto do mapa.
      for (const c of b.ele.chamadas) {
        expect(c.corpo).toBeNull();
        expect(c.caminho).toMatch(/^\/shipping\/v1\.0\/merchants\/merchant-[0-9a-f-]+\/deliveryAvailabilities\?latitude=-?[0-9.]+&longitude=-?[0-9.]+$/);
      }
      // Logo depois, a tela aberta não pergunta de novo.
      expect((await b.s.precos.pedir(r.presidente, null, {}, depois(1))).perguntou).toBe(0);
      await r.ifoodNa('c');
      expect((await b.s.precos.pedir(r.presidente, null, {}, depois(4))).perguntou).toBe(3);
      expect(p['318']).toBeTruthy();
    });

    it('o da casa volta em 5 minutos e chega a tempo: nenhuma proposta, e nenhum preço pedido', async () => {
      const r = await semNinguem();
      await r.entregador('Ana', 'c', { volta: 5, naRua: false });
      const id = await r.pedido({ km: 2, prometido: '20:45' });
      const { perguntou, lista } = await b.s.precos.pedir(r.presidente, null, {}, AGORA);
      expect([perguntou, b.ele.chamadas, lista.pedidos[0].situacao, lista.pedidos[0].daCasa]).toEqual([0, [], 'casa', expect.objectContaining({ nome: 'Ana', ok: true })]);
      // Nem pedindo só dele.
      expect(await recusado(b.s.precos.pedir(r.presidente, null, { pedidoId: id }, AGORA))).toMatchObject({ status: 409, code: 'TEM_DA_CASA' });
      expect(b.ele.chamadas).toEqual([]);
    });

    it('sem a posição e sem a história, não sabe quando ele volta: diz que não sabe, e não propõe', async () => {
      const r = await semNinguem();
      await r.entregador('Ana', 'c', { volta: null });
      const id = await r.pedido();
      const { perguntou, lista } = await b.s.precos.pedir(r.presidente, null, {}, AGORA);
      expect([perguntou, lista.pedidos[0].situacao, lista.pedidos[0].falta, lista.casa[0].situacao]).toEqual([0, 'nao_sei', 'volta', 'nao_sei']);
      // A pessoa, que está na loja e sabe, pode pedir o preço.
      expect((await precoDe(r, id)).centavos).toBe(1000);
    });

    it('sem a posição, mas com a história das entregas da loja, sabe', async () => {
      const r = await semNinguem();
      const ana = await r.entregador('Ana', 'c', { volta: null });
      // Vinte e uma entregas dela em outros dias: 2 km em 10 minutos, 4 de saída e 3 por quilômetro.
      for (let i = 1; i <= 21; i++) {
        const saiu = new Date(as('20:00').getTime() - i * 86_400_000);
        await r.pedido({ km: 2, mais: {
          status: 'concluido', entregador_id: ana, pronto_em: saiu.toISOString(), criado_em: depois(-30, saiu).toISOString(), despachado_em: saiu.toISOString(),
          entregue_em: depois(10, saiu).toISOString(), concluido_em: depois(95, saiu).toISOString(),
        } });
      }
      await r.pedido();
      const lista = await b.s.lista.ver(r.presidente, null, AGORA);
      // Saiu há 10 minutos para 2 km: 4 + 4 × 3 + 3 = 19 minutos de volta inteira; faltam 9.
      expect(lista.casa[0]).toMatchObject({ nome: 'Ana', situacao: 'volta', como: 'historia' });
      expect(horaDe(lista.casa[0].volta)).toBe('20:23');
      expect(lista.pedidos[0]).toMatchObject({ situacao: 'casa' });
    });

    it('o pedido do iFood e o da 99 que a loja entrega ocupam o entregador; o da plataforma, o agendado e a retirada ficam fora', async () => {
      const r = await semNinguem();
      await r.entregador('Ana', 'c');
      const raw = (deliveredBy: string) => ({ delivery: { deliveredBy, deliveryDateTime: as('20:33').toISOString() }, orderTiming: 'IMMEDIATE' });
      await r.pedido({ numero: 11, km: 4, mais: { canal: 'ifood', raw: raw('MERCHANT') } });
      await r.pedido({ numero: 12, km: 1, mais: { canal: 'ifood', raw: raw('IFOOD') } });
      await r.pedido({ numero: 13, mais: { tipo: 'retirada' } });
      await r.pedido({ numero: 14, mais: { agendamento: as('22:00').toISOString() } });
      await r.pedido({ numero: 15, km: 2, prometido: '20:40' });
      const lista = await b.s.lista.ver(r.presidente, null, AGORA);
      expect(lista.pedidos.map((p) => [p.numero, p.situacao, p.deFora]).sort()).toEqual([['11', 'casa', true], ['15', 'sem_preco', false]]);
      // Sem o do iFood na frente, a Ana levaria o 15 a tempo.
      await r.q(`delete from pedido_externo where tenant_id = $1 and numero = 11`, [r.t]);
      expect((await b.s.lista.ver(r.presidente, null, AGORA)).pedidos.map((p) => [p.numero, p.situacao])).toEqual([['15', 'casa']]);
    });

    it('o gerente vê só a loja dele; sem "Ver valores em R$", nenhum valor sai', async () => {
      const { r } = await aNoiteDoDesenho(b);
      await r.ifoodNa('n');
      await b.s.precos.pedir(r.presidente, null, {}, AGORA);
      const doGerente = await b.s.lista.ver(r.gerente, null, AGORA).catch((e) => e);
      expect(doGerente.getStatus?.()).toBe(403); // sem a loja dele no acesso, nada
      const dele = await b.s.lista.ver(r.gerente, r.lojas.n, AGORA);
      expect([dele.podeChamar, dele.lojas.map((l) => l.nome), dele.pedidos.map((p) => p.numero)]).toEqual([false, ['Loja Norte'], ['209', '207']]);
      const semValores = await r.pessoa('Vera', 'gerente', { unidade: r.lojas.n });
      const semReais = await b.s.lista.ver(semValores, r.lojas.n, AGORA);
      expect([semReais.valores, semReais.lojas[0].gasto, semReais.lojas[0].resta, semReais.ajustes.tetoPedido, de(semReais, 209).ofertas[0].centavos, de(semReais, 209).taxa]).toEqual([false, null, null, null, null, null]);
      expect(await recusado(b.s.lista.ver(await r.pessoa('Caio', 'supervisao', { unidade: r.lojas.n }), r.lojas.n, AGORA))).toMatchObject({ status: 403, code: 'SO_A_GESTAO' });
    });

    it('o ajuste "Pedido pronto há" segura a proposta, e o teto novo vale na hora', async () => {
      const r = await semNinguem();
      await r.pedido({ numero: 21, pronto: '20:07', ifood: [1700, 15] });
      await b.s.ajustes.salvar(r.presidente, { esperaMin: 8 });
      expect((await b.s.precos.pedir(r.presidente, null, {}, AGORA)).lista.pedidos[0].situacao).toBe('espera');
      expect(b.ele.chamadas).toEqual([]);
      expect((await b.s.precos.pedir(r.presidente, null, {}, depois(1))).lista.pedidos[0].situacao).toBe('teto');
      await b.s.ajustes.salvar(r.presidente, { tetoPedido: 2000 });
      expect((await b.s.lista.ver(r.presidente, null, depois(1))).pedidos[0].situacao).toBe('fora');
    });

    it('falta um dado do cliente: diz qual, e não pergunta o preço; o CEP se completa aqui', async () => {
      const r = await semNinguem();
      const id = await r.pedido({ mais: { endereco_cep: null } });
      const { perguntou, lista } = await b.s.precos.pedir(r.presidente, null, {}, AGORA);
      expect([perguntou, lista.pedidos[0].faltaDado]).toEqual([0, ['o CEP']]);
      expect(await recusado(b.s.precos.pedir(r.presidente, null, { pedidoId: id }, AGORA))).toMatchObject({ code: 'FALTA_DADO', details: { falta: ['o CEP'] } });
      expect(await recusado(b.s.chamar.completarCep(r.presidente, null, { pedidoId: id, cep: '123' }, AGORA))).toMatchObject({ status: 400 });
      expect(await b.s.chamar.completarCep(r.presidente, null, { pedidoId: id, cep: '01000-123' }, AGORA)).toEqual({ ok: true, jaFoi: false });
      expect(await b.s.chamar.completarCep(r.presidente, null, { pedidoId: id, cep: '02000-000' }, AGORA)).toEqual({ ok: true, jaFoi: true });
      expect((await r.noBanco(id)).endereco_cep).toBe('01000123');
      expect((await precoDe(r, id)).centavos).toBe(1000);
    });

    it('a recusa do serviço aparece com o motivo; a da loja inteira não é repetida para os outros pedidos', async () => {
      const r = await semNinguem();
      await r.pedido({ numero: 31, prometido: '20:45' });
      await r.pedido({ numero: 32, prometido: '20:50', km: 2.4 });
      b.ele.responde.preco = recusaDele('UnavailableFleet');
      const { lista } = await b.s.precos.pedir(r.presidente, null, {}, AGORA);
      expect(b.ele.das('preco')).toHaveLength(1);
      expect(de(lista, 31).semPreco.motivo).toBe('O iFood não tem entregador por perto agora.');
      expect(de(lista, 32).semPreco).toBeNull();
      expect((await b.s.precos.pedir(r.presidente, null, {}, depois(1))).perguntou).toBe(0);
      b.ele.responde = {};
      expect((await b.s.precos.pedir(r.presidente, null, {}, depois(3))).perguntou).toBe(2);
    });
  });

  describe('chamar', () => {
    it('com o PIN do presidente: uma corrida, o corpo da documentação e só o que o serviço precisa', async () => {
      const r = await semNinguem();
      const id = await r.pedido({ numero: 318, taxa: 7, ifood: [1100, 15] });
      const q = await precoDe(r, id);
      const corpo = corpoDe(id, q);
      const a = await b.s.chamar.chamar(r.presidente, null, corpo, AGORA);
      expect(a).toEqual({ jaFoi: false, corrida: { id: expect.any(String), situacao: 'procurando', centavos: 1100, motivo: null, chega: as('20:29').toISOString() } });

      const [foi] = b.ele.das('chamar');
      expect(foi.chave).toBe(a.corrida.id);
      expect(foi.corpo).toEqual({
        customer: { name: 'Cliente', phone: { countryCode: '55', areaCode: '11', number: '900000318', type: 'CUSTOMER' } },
        delivery: {
          merchantFee: 0, quoteId: expect.stringMatching(/^cotacao-/),
          deliveryAddress: {
            postalCode: '01000000', streetNumber: '318', streetName: 'Rua das Andorinhas', neighborhood: 'Centro', city: 'Cidade do Teste', state: 'SP', country: 'BR',
            coordinates: { latitude: expect.any(Number), longitude: -28 },
          },
        },
        items: [{ id: a.corrida.id, name: '1 volume', externalCode: a.corrida.id, quantity: 1, unitPrice: 0, price: 0, optionsPrice: 0, totalPrice: 0 }],
      });
      expect(JSON.stringify(foi.corpo)).not.toContain('Inventado'); // só o primeiro nome

      // O segundo toque é a mesma corrida: sem PIN e sem outro chamado.
      expect(await b.s.chamar.chamar(r.presidente, null, { ...corpo, pin: undefined }, AGORA)).toEqual({ ...a, jaFoi: true });
      // A mesma chave com outro pedido ou outro preço não é o segundo toque.
      for (const outro of [{ pedidoId: randomUUID() }, { centavos: 900 }])
        expect(await recusado(b.s.chamar.chamar(r.presidente, null, { ...corpo, ...outro }, AGORA))).toMatchObject({ status: 409, code: 'OUTRO_CHAMADO' });
      expect([b.ele.das('chamar').length, (await r.corridas()).length]).toEqual([1, 1]);
      const lista = await b.s.lista.ver(r.presidente, null, AGORA);
      expect([lista.pedidos[0].situacao, lista.pedidos[0].corrida?.situacao, lista.lojas[0].gasto, lista.lojas[0].resta]).toEqual(['chamada', 'procurando', 1100, 4900]);
      // O pedido não sai do lugar só porque alguém foi chamado.
      expect((await r.noBanco(id)).status).toBe('pronto');
      const [trilha] = await r.trilha('chamou_entregador_de_fora');
      expect(trilha).toMatchObject({ centavos: 1100, aprovado: 1100, situacao: 'procurando' });
      expect(JSON.stringify(trilha)).not.toContain(PIN);
    });

    it('sem o PIN, com o PIN errado, pelo gerente, na loja ou na empresa de outro: recusa, e nada sai', async () => {
      const { r, p } = await aNoiteDoDesenho(b);
      const outra = await b.rede();
      await r.ifoodNa('n');
      const q = await precoDe(r, p['209']);
      const corpo = corpoDe(p['209'], q);
      b.ele.chamadas = [];
      const tenta = (u: any, unidade: string | null, mais: Record<string, unknown> = {}) => recusado(b.s.chamar.chamar(u, unidade, { ...corpo, ...mais }, AGORA));
      expect(await tenta(r.presidente, null, { pin: undefined })).toMatchObject({ status: 400, code: 'FALTA_PIN' });
      expect(await tenta(r.presidente, null, { pin: '12' })).toMatchObject({ status: 400, code: 'PIN_FORMATO' });
      expect(await tenta(r.presidente, null, { pin: PIN_ERRADO })).toMatchObject({ status: 403, code: 'PIN_ERRADO', details: { restam: 4 } });
      expect(await tenta(r.gerente, r.lojas.n)).toMatchObject({ status: 403 });
      // O PIN é de quem está com a tela aberta: outro presidente, com o PIN dele, não aprova com o da Helena.
      const semPin = await r.pessoa('Otávio', 'presidente', { valores: true });
      expect(await tenta(semPin, null)).toMatchObject({ status: 403, code: 'SEM_PIN' });
      expect(await tenta(r.presidente, r.lojas.c)).toMatchObject({ status: 404, code: 'PEDIDO_NAO_ENCONTRADO' });
      expect(await tenta(outra.presidente, null)).toMatchObject({ status: 404, code: 'PEDIDO_NAO_ENCONTRADO' });
      // O preço de outro pedido não serve neste, e o corpo com campo a mais não entra.
      expect(await tenta(r.presidente, null, { pedidoId: p['318'] })).toMatchObject({ code: 'PRECO_VENCEU' });
      expect(await tenta(r.presidente, null, { endereco: 'Rua X' })).toMatchObject({ status: 400 });
      expect([b.ele.chamadas, await r.corridas(), await outra.corridas()]).toEqual([[], [], []]);
      expect(await r.trilha('entregador_de_fora_pin_errado')).toEqual([{ em: expect.any(String), restam: 4 }]);
      // Cinco erros: nem o certo entra mais hoje.
      for (const restam of [3, 2, 1]) expect(await tenta(r.presidente, null, { pin: PIN_ERRADO })).toMatchObject({ details: { restam } });
      expect(await tenta(r.presidente, null, { pin: PIN_ERRADO })).toMatchObject({ code: 'PIN_BLOQUEADO' });
      expect(await tenta(r.presidente, null)).toMatchObject({ status: 409, code: 'PIN_BLOQUEADO' });
      expect([b.ele.chamadas, await r.corridas()]).toEqual([[], []]);
    });

    it('o teto do pedido: no limite passa, um centavo acima não', async () => {
      const r = await semNinguem();
      const [cabe, passa] = [await r.pedido({ km: 2, ifood: [1500, 15] }), await r.pedido({ km: 2.2, ifood: [1501, 15] })];
      const q = await precoDe(r, passa);
      expect(await recusado(b.s.chamar.chamar(r.presidente, null, corpoDe(passa, q), AGORA))).toMatchObject({ status: 409, code: 'ACIMA_DO_TETO' });
      expect(await recusado(b.s.chamar.pedir(r.presidente, null, { pedidoId: passa, precoId: q.precoId }, AGORA))).toMatchObject({ code: 'ACIMA_DO_TETO' });
      expect((await chamar(r, cabe)).centavos).toBe(1500);
      expect(b.ele.das('chamar')).toHaveLength(1);
    });

    it('o teto do dia é de cada loja: no limite passa, um centavo acima não, e a noite de ontem não conta', async () => {
      const r = await semNinguem();
      const conta = (loja: 'c' | 'n', centavos: number, dia: string, mais = '') =>
        r.q(`insert into entrega_fora_corrida (tenant_id, unidade_id, servico, chave, dia, cotacao_id, aprovado_centavos, centavos, prev_chega_em, pediu_em, fim_em, entregou_em${mais && ', cobranca'})
             values ($1, $2, 'ifood', gen_random_uuid(), $3, 'x', $4, $4, now(), now(), now(), now()${mais && `, '${mais}'`})`, [r.t, r.lojas[loja], dia, centavos]);
      await conta('c', 4999, '2027-09-17');
      await conta('c', 5000, '2027-09-16');
      await conta('n', 6000, '2027-09-17');
      await conta('c', 3000, '2027-09-17', 'nada');
      const [umAMais, noLimite] = [await r.pedido({ km: 2, ifood: [1002, 15] }), await r.pedido({ km: 2.2, ifood: [1001, 15] })];
      expect(await recusado(b.s.chamar.chamar(r.presidente, null, corpoDe(umAMais, await precoDe(r, umAMais)), AGORA))).toMatchObject({ code: 'TETO_DO_DIA' });
      expect((await chamar(r, noLimite)).centavos).toBe(1001);
      expect((await b.s.lista.ver(r.presidente, null, AGORA)).lojas[0]).toMatchObject({ gasto: 6000, resta: 0 });
      // De madrugada o dia ainda é o da noite; às 6h começa outro.
      expect((await b.s.lista.ver(r.presidente, null, as('05:59', '2027-09-18'))).lojas[0].gasto).toBe(6000);
      expect((await b.s.lista.ver(r.presidente, null, as('06:00', '2027-09-18'))).lojas[0].gasto).toBe(0);
    });

    it('duas aprovações ao mesmo tempo, com dinheiro para uma: só uma sai', async () => {
      const r = await semNinguem();
      await b.s.ajustes.salvar(r.presidente, { tetoDia: 4000 });
      const ids = [await r.pedido({ km: 2, ifood: [1400, 15] }), await r.pedido({ km: 2.2, ifood: [1400, 15] }), await r.pedido({ km: 2.4, ifood: [1400, 15] })];
      await chamar(r, ids[0]);
      const corpos = [corpoDe(ids[1], await precoDe(r, ids[1])), corpoDe(ids[2], await precoDe(r, ids[2]))];
      const deram = await b.comTudoNaFila(
        (c) => c.query(`select pg_advisory_xact_lock(hashtext($1), 0)`, [`entregador-de-fora:${r.lojas.c}`]), 2, () => corpos.map((c) => b.s.chamar.chamar(r.presidente, null, c, AGORA)),
      );
      expect(deram.map((x) => (x.status === 'fulfilled' ? 'saiu' : x.reason.getResponse().code)).sort()).toEqual(['TETO_DO_DIA', 'saiu']);
      expect([b.ele.das('chamar').length, (await r.corridas()).length]).toEqual([2, 2]);
    });

    it('o toque em dobro ao mesmo tempo é uma corrida só', async () => {
      const r = await semNinguem();
      const id = await r.pedido();
      const corpo = corpoDe(id, await precoDe(r, id));
      const deram = await b.comTudoNaFila(
        (c) => c.query(`select pg_advisory_xact_lock(hashtext($1), 0)`, [`entregador-de-fora:${r.lojas.c}`]), 2, () => [0, 1].map(() => b.s.chamar.chamar(r.presidente, null, corpo, AGORA)),
      );
      expect(deram.map((x: any) => x.value?.jaFoi).sort()).toEqual([false, true]);
      expect(new Set(deram.map((x: any) => x.value.corrida.id)).size).toBe(1);
      expect([b.ele.das('chamar').length, (await r.corridas()).length]).toEqual([1, 1]);
    });

    it('uma aprovação vale para um valor: o preço que subiu pede outra, e o que baixou sai pelo menor', async () => {
      const r = await semNinguem();
      const id = await r.pedido({ km: 2, prometido: '21:30', ifood: [1100, 15] });
      const q = await precoDe(r, id);
      expect(await recusado(b.s.chamar.chamar(r.presidente, null, corpoDe(id, q, { centavos: 900 }), AGORA))).toMatchObject({ status: 409, code: 'PRECO_MUDOU', details: { precoId: q.precoId, centavos: 1100 } });
      // Dezesseis minutos depois, a hora de chegar não vale mais: o Regem pede outro preço antes de chamar.
      await r.pedido({ km: 2, mais: { status: 'cancelado' }, ifood: [1101, 15] });
      const subiu = await recusado(b.s.chamar.chamar(r.presidente, null, corpoDe(id, q), depois(16)));
      expect(subiu).toMatchObject({ status: 409, code: 'PRECO_MUDOU', details: { centavos: 1101 } });
      expect(subiu.details.precoId).not.toBe(q.precoId);
      expect([b.ele.das('chamar'), await r.corridas()]).toEqual([[], []]);
      await r.pedido({ km: 2, mais: { status: 'cancelado' }, ifood: [1050, 15] });
      const a = await b.s.chamar.chamar(r.presidente, null, corpoDe(id, q), depois(17));
      expect(a.corrida).toMatchObject({ centavos: 1050, chega: depois(32).toISOString() });
      expect(await r.corridas()).toMatchObject([{ aprovado_centavos: 1100, centavos: 1050 }]);
    });

    it('a resposta que se perdeu vira "não sei se foi": nunca sai outro chamado, e o aviso do iFood resolve', async () => {
      const r = await semNinguem();
      const id = await r.pedido();
      const corpo = corpoDe(id, await precoDe(r, id));
      b.ele.responde.chamar = semResposta;
      const a = await b.s.chamar.chamar(r.presidente, null, corpo, AGORA);
      expect(a.corrida.situacao).toBe('a_conferir');
      // O mesmo toque, outro toque e a rotina: nada chama de novo.
      expect((await b.s.chamar.chamar(r.presidente, null, corpo, depois(1))).corrida).toEqual(a.corrida);
      expect(await recusado(b.s.chamar.chamar(r.presidente, null, { ...corpo, chave: randomUUID() }, depois(1)))).toMatchObject({ code: 'JA_TEM_CORRIDA' });
      await b.s.rotina.volta(depois(20), r.t);
      expect(b.ele.das('chamar')).toHaveLength(1);
      // A dúvida conta no dinheiro do dia.
      expect((await b.s.lista.ver(r.presidente, null, AGORA)).lojas[0].gasto).toBe(1000);

      // Chega o aviso de um pedido que o Regem não conhece: o detalhe dele traz o código da corrida.
      const externo = `ifood-${randomUUID()}`;
      b.ele.responde.detalhe = semResposta;
      expect(await avisar(r, externo, 'PLACED')).toBe('volta'); // não deu para saber: o iFood manda de novo
      b.ele.responde.detalhe = () => ({ status: 200, corpo: { id: externo, salesChannel: 'POS', items: [{ externalCode: a.corrida.id }] } });
      expect(await avisar(r, externo, 'PLACED')).toBe('feito');
      expect(await r.corridas()).toMatchObject([{ externo_id: externo, chave: corpo.chave }]);
      expect((await b.s.corridas.lista(r.presidente, null, {}, AGORA)).corridas).toMatchObject([{ situacao: 'procurando', conferir: null }]);
    });

    it('com uma dúvida aberta, o aviso do pedido de outra pessoa segue o caminho dele', async () => {
      const r = await semNinguem();
      const id = await r.pedido();
      b.ele.responde.chamar = () => ({ status: 503 });
      expect(await chamar(r, id)).toMatchObject({ situacao: 'a_conferir' });
      const normal = `pedido-${randomUUID()}`;
      b.ele.responde.detalhe = () => ({ status: 200, corpo: { id: normal, salesChannel: 'IFOOD', items: [{ externalCode: '10' }] } });
      expect(await avisar(r, normal, 'PLACED')).toBe('nao');
      // O pedido que já é da loja nem pede o detalhe.
      const conhecido = `pedido-${randomUUID()}`;
      await r.pedido({ mais: { canal: 'ifood', external_id: conhecido } });
      b.ele.chamadas = [];
      expect([await avisar(r, conhecido, 'CONFIRMED'), b.ele.chamadas]).toEqual(['nao', []]);
    });

    it('o iFood recusou, ou nem recebeu: nada é cobrado, e o pedido continua esperando', async () => {
      const r = await semNinguem();
      const id = await r.pedido();
      b.ele.responde.chamar = recusaDele('HighDemand');
      expect(await chamar(r, id)).toMatchObject({ situacao: 'recusada', motivo: 'O iFood está com muitos pedidos agora. Tente daqui a pouco.' });
      b.ele.responde.chamar = semConexao;
      expect(await chamar(r, id)).toMatchObject({ situacao: 'recusada', motivo: 'O iFood não respondeu. Tente de novo daqui a pouco.' });
      const lista = await b.s.lista.ver(r.presidente, null, AGORA);
      expect([lista.lojas[0].gasto, lista.pedidos[0].situacao, lista.pedidos[0].ultimaCorrida?.situacao]).toEqual([0, 'fora', 'recusada']);
      b.ele.responde = {};
      expect(await chamar(r, id)).toMatchObject({ situacao: 'procurando' });
    });

    it('o pedido que não pode ir com o de fora: a receber, do iFood, da 99, já com alguém, já na rua e cancelado', async () => {
      const r = await semNinguem();
      const ana = await r.entregador('Ana', 'c', { volta: null });
      const caso = async (mais: Record<string, unknown>, o: Record<string, unknown> = {}) => {
        const id = await r.pedido({ ...o, mais });
        // Um preço guardado para ele: a recusa não depende de a tela esconder o botão.
        const [{ id: precoId }] = await r.q(
          `insert into entrega_fora_preco (tenant_id, unidade_id, servico, pedidos, cotacao_id, centavos, vale_ate, chega_em, pedido_em)
           values ($1, $2, 'ifood', array[$3::uuid], 'x', 900, $4, $5, $6) returning id`, [r.t, r.lojas.c, id, depois(600), depois(15), AGORA],
        );
        return (await recusado(b.s.chamar.chamar(r.presidente, null, corpoDe(id, { precoId, centavos: 900 }), AGORA))).code;
      };
      const entregaDaLoja = { delivery: { deliveredBy: 'MERCHANT', deliveryDateTime: as('20:45').toISOString() } };
      expect(await caso({}, { receber: 'dinheiro' })).toBe('A_RECEBER');
      expect(await caso({ canal: 'ifood', raw: entregaDaLoja })).toBe('PEDIDO_DE_FORA');
      expect(await caso({ canal: '99food', raw: { delivery_type: 2 } })).toBe('PEDIDO_DE_FORA');
      expect(await caso({ entregador_id: ana, entregador_nome: 'Ana' })).toBe('JA_TEM_QUEM_LEVA');
      for (const status of ['despachado', 'cancelado', 'entregue', 'confirmado']) expect(await caso({ status })).toBe('PEDIDO_SAIU');
      expect([b.ele.chamadas, await r.corridas()]).toEqual([[], []]);
    });

    it('o pedido que mudou no meio da aprovação é conferido de novo, com a linha travada', async () => {
      const r = await semNinguem();
      const ana = await r.entregador('Ana', 'c', { volta: null });
      const muda: [string, string][] = [
        [`status = 'cancelado'`, 'PEDIDO_SAIU'], [`status = 'despachado'`, 'PEDIDO_SAIU'], [`pago = false, status_pagamento = 'na_entrega'`, 'A_RECEBER'], [`entregador_id = '${ana}', entregador_nome = 'Ana'`, 'JA_TEM_QUEM_LEVA'],
        [`endereco_rua = 'Rua dos Canários'`, 'ENDERECO_MUDOU'], [`endereco_numero = '999'`, 'ENDERECO_MUDOU'], [`endereco_bairro = 'Outro bairro'`, 'ENDERECO_MUDOU'], [`endereco_cep = '01000-999'`, 'ENDERECO_MUDOU'],
      ];
      for (const [como, code] of muda) {
        const id = await r.pedido();
        const corpo = corpoDe(id, await precoDe(r, id));
        const [um] = await b.comTudoNaFila((c) => c.query(`update pedido_externo set ${como} where id = $1`, [id]), 1, () => [b.s.chamar.chamar(r.presidente, null, corpo, AGORA)]);
        expect([como, um.status === 'rejected' ? um.reason.getResponse().code : 'chamou']).toEqual([como, code]);
      }
      expect([b.ele.das('chamar'), await r.corridas()]).toEqual([[], []]);
    });

    it('o endereço que mudou depois do preço: aquele preço não vale mais, e o Regem pede outro', async () => {
      const r = await semNinguem();
      const id = await r.pedido({ ifood: [1100, 15] });
      const corpo = corpoDe(id, await precoDe(r, id));
      await b.q(`update pedido_externo set endereco_numero = '999', alterado_em = $2 where id = $1`, [id, depois(1)]);
      await b.q(`update entregador_chegada set criado_em = $2 where pedido_id = $1`, [id, depois(1)]); // o lugar novo já achado no mapa
      expect(await recusado(b.s.chamar.chamar(r.presidente, null, corpo, depois(2)))).toMatchObject({ status: 409, code: 'PRECO_VENCEU' });
      expect((await b.s.lista.ver(r.presidente, null, depois(2))).pedidos[0].ofertas).toEqual([]);
      const pedidos = b.ele.das('preco').length;
      const { lista } = await b.s.precos.pedir(r.presidente, null, {}, depois(2));
      expect([b.ele.das('preco').length - pedidos, lista.pedidos[0].ofertas.length, await r.corridas()]).toEqual([1, 1, []]);
    });
  });

  describe('a corrida até a porta', () => {
    const uma = async (o: Record<string, unknown> = {}) => {
      const r = await semNinguem();
      const pedido = await r.pedido({ numero: 318, taxa: 7, ifood: [1100, 15], ...o });
      const corrida = (await chamar(r, pedido)).id;
      return { r, pedido, corrida, externo: await externoDe(r, corrida) };
    };
    const comoEsta = async (r: Rede, corrida: string, agora = AGORA) => (await b.s.corridas.lista(r.presidente, null, {}, agora)).corridas.find((c) => c.id === corrida)!;

    it('do aceite à entrega: o pedido sai e é entregue pelo caminho de sempre, e o cliente sabe quem leva', async () => {
      const { r, pedido, corrida, externo } = await uma();
      expect(await avisar(r, externo, 'ASSIGN_DRIVER', depois(2), { workerName: 'Jorge Motoqueiro Lima', workerVehicleType: 'MOTORCYCLE' })).toBe('feito');
      expect(await comoEsta(r, corrida)).toMatchObject({ situacao: 'vindo', entregador: 'Jorge', podeCancelar: true });
      expect((await r.noBanco(pedido)).status).toBe('pronto');
      await avisar(r, externo, 'ARRIVED_AT_ORIGIN', depois(6));
      await avisar(r, externo, 'DISPATCHED', depois(8));
      expect(await r.noBanco(pedido)).toMatchObject({ status: 'despachado', entregador_id: null });
      expect(await comoEsta(r, corrida)).toMatchObject({ situacao: 'rua', podeCancelar: false });
      await avisar(r, externo, 'CONCLUDED', depois(17));
      expect(await r.noBanco(pedido)).toMatchObject({ status: 'entregue', entregador_id: null });
      const fim = await comoEsta(r, corrida, depois(20));
      expect(fim).toMatchObject({ situacao: 'entregue', centavos: 1100, taxa: 700, cobranca: 'valor', atrasoMin: 0, recados: [], podeCancelar: false, conferir: null });
      expect(Object.entries(fim.horas).map(([k, v]) => [k, horaDe(v)])).toEqual([
        ['pediu', '20:14'], ['aceitou', '20:16'], ['naLoja', '20:20'], ['pegou', '20:22'], ['noCliente', null], ['entregou', '20:31'], ['voltou', null], ['cancelou', null],
      ]);
      expect((await b.s.lista.ver(r.presidente, null, depois(20))).lojas[0].gasto).toBe(1100);
      expect((await r.trilha('saiu_com_entregador_de_fora')).length).toBe(1);
      expect((await r.trilha('entregue_por_entregador_de_fora')).length).toBe(1);
      // O acerto do entregador da casa não recebe este pedido.
      expect((await r.noBanco(pedido)).entregador_fechamento_id).toBeNull();
    });

    it('os avisos fora de ordem e repetidos não voltam a situação', async () => {
      const { r, pedido, corrida, externo } = await uma();
      const id = randomUUID();
      expect(await avisar(r, externo, 'CONCLUDED', depois(17), {}, id)).toBe('feito');
      expect(await avisar(r, externo, 'CONCLUDED', depois(17), {}, id)).toBe('feito');
      for (const nome of ['DISPATCHED', 'ASSIGN_DRIVER', 'CANCELLED', 'DELIVERY_RETURNED_TO_ORIGIN']) await avisar(r, externo, nome, depois(18));
      expect(await comoEsta(r, corrida)).toMatchObject({ situacao: 'entregue', horas: { pegou: depois(17).toISOString(), voltou: null, cancelou: null } });
      expect((await r.noBanco(pedido)).status).toBe('entregue');
      const [{ n }] = await r.q('select count(*)::int as n from entrega_fora_evento where corrida_id = $1', [corrida]);
      expect(n).toBe(5);
      expect((await r.trilha('entregue_por_entregador_de_fora')).length).toBe(1);
    });

    it('os dois avisos ao mesmo tempo esperam a vez: o pedido sai uma vez', async () => {
      const { r, pedido, corrida, externo } = await uma();
      const deram = await b.comTudoNaFila((c) => c.query('select id from entrega_fora_corrida where id = $1 for update', [corrida]), 2, () => [
        avisar(r, externo, 'DISPATCHED', depois(8)), avisar(r, externo, 'CONCLUDED', depois(9)),
      ]);
      expect(deram.map((x: any) => x.value)).toEqual(['feito', 'feito']);
      await b.s.rotina.volta(depois(10), r.t);
      expect([(await r.noBanco(pedido)).status, (await comoEsta(r, corrida)).situacao]).toEqual(['entregue', 'entregue']);
      expect((await r.corridas())[0].a_fazer).toEqual([]);
    });

    it('voltou: cobra, conta no dia, e o pedido volta a esperar quem leve; outra corrida é outra aprovação', async () => {
      const { r, pedido, corrida, externo } = await uma({ prometido: '21:30' });
      await avisar(r, externo, 'DISPATCHED', depois(8));
      await avisar(r, externo, 'DELIVERY_RETURN_CODE_REQUESTED', depois(20), { HANDSHAKE_CODE: '4812' });
      expect(await comoEsta(r, corrida, depois(20))).toMatchObject({ situacao: 'rua', codigoDaVolta: '4812' });
      await avisar(r, externo, 'DELIVERY_RETURNED_TO_ORIGIN', depois(30));
      expect(await comoEsta(r, corrida, depois(30))).toMatchObject({ situacao: 'voltou', cobranca: 'valor', codigoDaVolta: null });
      const lista = await b.s.lista.ver(r.presidente, null, depois(31));
      expect(lista.pedidos[0]).toMatchObject({ id: pedido, voltou: true, corrida: null, ultimaCorrida: { situacao: 'voltou' } });
      // Mandar de novo com um de fora: outro preço, outra aprovação, outra corrida.
      expect(await chamar(r, pedido, depois(31))).toMatchObject({ situacao: 'procurando' });
      expect((await b.s.lista.ver(r.presidente, null, depois(31))).lojas[0].gasto).toBe(2200);
      // Ou com alguém da casa, pelo "Trocar entregador" do Painel.
      const outro = await uma({ prometido: '21:30' });
      await avisar(outro.r, outro.externo, 'DELIVERY_RETURNED_TO_ORIGIN', depois(30));
      const ana = await outro.r.entregador('Ana', 'c');
      await b.s.delivery.trocarEntregador(outro.r.t, { colaboradorId: outro.r.presidente.colaboradorId, categoria: 'presidente' } as any, outro.pedido, { entregadorId: ana, de: null } as any);
      expect(await outro.r.noBanco(outro.pedido)).toMatchObject({ status: 'despachado', entregador_id: ana });
      expect((await b.s.lista.ver(outro.r.presidente, null, depois(31))).pedidos).toEqual([]);
    });

    it('ninguém aceitou em 5 minutos: o Regem cancela lá, e o pedido volta para os da casa sem custo', async () => {
      const { r, pedido, corrida, externo } = await uma();
      expect(await b.s.rotina.volta(depois(5), r.t)).toEqual({ refeitas: 0, desistiu: 0 });
      expect(b.ele.das('cancelar')).toEqual([]);
      expect(await b.s.rotina.volta(new Date(depois(5).getTime() + 1000), r.t)).toEqual({ refeitas: 0, desistiu: 1 });
      expect(b.ele.das('cancelar').map((c) => c.corpo)).toEqual([{ reason: 'RESTAURANTE SEM MOTOBOY', cancellationCode: 504 }]);
      // Quem diz que acabou é o iFood: até lá, a corrida está cancelando, e o pedido ainda é dela.
      expect(await comoEsta(r, corrida)).toMatchObject({ situacao: 'procurando', cancelando: true });
      expect((await b.s.rotina.volta(depois(6), r.t)).desistiu).toBe(0);
      await avisar(r, externo, 'CANCELLED', depois(6));
      expect(await comoEsta(r, corrida)).toMatchObject({ situacao: 'ninguem', cobranca: 'nada' });
      const lista = await b.s.lista.ver(r.presidente, null, depois(7));
      expect([lista.pedidos[0].id, lista.pedidos[0].corrida, lista.pedidos[0].ultimaCorrida?.situacao, lista.lojas[0].gasto]).toEqual([pedido, null, 'ninguem', 0]);
      expect((await r.noBanco(pedido)).status).toBe('pronto');
      expect((await r.trilha('corrida_de_fora_acabou_sem_levar')).length).toBe(1);
    });

    it('alguém aceita no mesmo instante do cancelamento: vale o que o iFood diz', async () => {
      const { r, corrida, externo } = await uma();
      await b.s.rotina.volta(depois(6), r.t);
      await avisar(r, externo, 'ASSIGN_DRIVER', depois(6), { workerName: 'Jorge' });
      await avisar(r, externo, 'CANCELLATION_REQUEST_FAILED', depois(6));
      expect(await comoEsta(r, corrida)).toMatchObject({ situacao: 'vindo', cancelando: false, recados: [] });
      b.ele.chamadas = [];
      await b.s.rotina.volta(depois(15), r.t);
      expect(b.ele.chamadas).toEqual([]);
      // Cancelada depois do aceite: não se sabe se houve taxa, e por isso conta no teto.
      await avisar(r, externo, 'CANCELLED', depois(16));
      expect(await comoEsta(r, corrida)).toMatchObject({ situacao: 'cancelada', cobranca: 'a_conferir', recados: ['Foi cancelada depois de um entregador aceitar. Confira no Portal do Parceiro se houve taxa.'] });
      expect((await b.s.lista.ver(r.presidente, null, depois(16))).lojas[0].gasto).toBe(1100);
    });

    it('não conseguiu cancelar: diz à pessoa, e tenta de novo depois de 3 minutos', async () => {
      const { r, corrida } = await uma();
      b.ele.responde.motivos = () => ({ status: 204 });
      expect((await b.s.rotina.volta(depois(6), r.t)).desistiu).toBe(0);
      expect((await comoEsta(r, corrida)).recados).toEqual(['Ninguém aceitou em 5 minutos, e não consegui cancelar. Cancele no Portal do Parceiro.']);
      b.ele.chamadas = [];
      await b.s.rotina.volta(depois(8), r.t);
      expect(b.ele.chamadas).toEqual([]);
      // Tenta por 3 horas. Depois quem diz o que houve é a pessoa, na mesma hora em que a tela pede, e o iFood não é mais chamado (V123).
      await b.s.rotina.volta(depois(180), r.t);
      expect(b.ele.das('motivos').length).toBe(1);
      b.ele.chamadas = [];
      b.ele.responde = {};
      expect((await b.s.rotina.volta(new Date(depois(180).getTime() + 1000), r.t)).desistiu).toBe(0);
      expect([b.ele.chamadas, (await comoEsta(r, corrida, new Date(depois(180).getTime() + 1000))).conferir]).toEqual([[], 'acabou']);
    });

    it('o iFood voltou a deixar: a tentativa seguinte cancela', async () => {
      const { r } = await uma();
      b.ele.responde.motivos = () => ({ status: 204 });
      expect((await b.s.rotina.volta(depois(6), r.t)).desistiu).toBe(0);
      b.ele.responde = {};
      expect((await b.s.rotina.volta(depois(10), r.t)).desistiu).toBe(1);
    });

    it('a pessoa cancela com um motivo do iFood; depois que o entregador pegou o pedido, não', async () => {
      const { r, pedido, corrida, externo } = await uma();
      await avisar(r, externo, 'ASSIGN_DRIVER', depois(2));
      expect(await b.s.corridas.motivos(r.presidente, null, corrida)).toEqual({ motivos: MOTIVOS.map((m) => ({ id: m.cancelCodeId, descricao: m.description })), jaAceitou: true });
      const cancelar = (corpo: Record<string, unknown>, em = depois(3)) => b.s.corridas.cancelar(r.presidente, null, corrida, { motivoId: 501, porque: 'Um da casa voltou', ...corpo }, em);
      expect(await recusado(cancelar({ motivoId: 999 }))).toMatchObject({ code: 'MOTIVO_INVALIDO' });
      expect(await recusado(cancelar({ porque: 'Porque sim' }))).toMatchObject({ status: 400 });
      b.ele.responde.cancelar = () => ({ status: 409, corpo: {} });
      expect(await recusado(cancelar({}))).toMatchObject({ code: 'NAO_CANCELOU' });
      b.ele.responde = {};
      expect((await cancelar({})).corrida).toMatchObject({ situacao: 'vindo', cancelando: true, cancelouPor: 'Helena', motivo: 'Um da casa voltou' });
      expect(await recusado(cancelar({}, depois(3.5)))).toMatchObject({ code: 'JA_PEDIU' });
      await avisar(r, externo, 'CANCELLED', depois(4));
      expect(await comoEsta(r, corrida)).toMatchObject({ situacao: 'cancelada', motivo: 'Um da casa voltou' });
      expect(await recusado(cancelar({}, depois(6)))).toMatchObject({ code: 'JA_ACABOU' });
      expect((await b.s.lista.ver(r.presidente, null, depois(6))).pedidos[0]).toMatchObject({ id: pedido, corrida: null });

      const outra = await uma();
      await avisar(outra.r, outra.externo, 'DISPATCHED', depois(5));
      expect(await recusado(b.s.corridas.cancelar(outra.r.presidente, null, outra.corrida, { motivoId: 501, porque: 'Outro motivo' }, depois(6)))).toMatchObject({ code: 'JA_ESTA_COM_O_PEDIDO' });
      expect(await recusado(b.s.corridas.motivos(r.presidente, null, outra.corrida))).toMatchObject({ status: 404, code: 'CORRIDA_NAO_ENCONTRADA' });
    });

    it('a resposta perdida que ninguém esclareceu: a pessoa confere no Portal', async () => {
      const r = await semNinguem();
      const pedido = await r.pedido();
      b.ele.responde.chamar = semResposta;
      const nao = (await chamar(r, pedido)).id;
      expect(await comoEsta(r, nao)).toMatchObject({ situacao: 'a_conferir', conferir: 'recebeu', recados: [expect.stringContaining('Não chamo outra sozinho')] });
      expect(await recusado(b.s.corridas.conferir(r.presidente, null, nao, { foi: 'entregue' }, AGORA))).toMatchObject({ code: 'NADA_A_CONFERIR' });
      expect((await b.s.corridas.conferir(r.presidente, null, nao, { foi: 'nao' }, AGORA)).corrida).toMatchObject({ situacao: 'recusada', cobranca: 'nada' });
      const sim = (await chamar(r, pedido, depois(2))).id;
      expect((await b.s.corridas.conferir(r.presidente, null, sim, { foi: 'sim' }, depois(3))).corrida).toMatchObject({ situacao: 'procurando', conferir: null });
      expect(await recusado(b.s.corridas.conferir(r.presidente, null, sim, { foi: 'nao' }, depois(3)))).toMatchObject({ code: 'NADA_A_CONFERIR' });
      // Três horas sem fim: a pessoa diz o que houve, e o pedido anda.
      expect(await comoEsta(r, sim, depois(185))).toMatchObject({ conferir: 'acabou', recados: [expect.stringContaining('não teve fim')] });
      expect((await b.s.corridas.conferir(r.presidente, null, sim, { foi: 'entregue' }, depois(185))).corrida).toMatchObject({ situacao: 'entregue' });
      expect((await r.noBanco(pedido)).status).toBe('entregue');
    });

    it('o que não deu para fazer no pedido na hora, a rotina refaz; o pedido não é chamado de novo enquanto isso', async () => {
      const { r, pedido, corrida, externo } = await uma();
      const falha = jest.spyOn(b.s.delivery, 'despachar').mockRejectedValue(new Error('o banco piscou'));
      await avisar(r, externo, 'CONCLUDED', depois(10));
      expect([(await r.noBanco(pedido)).status, (await r.corridas())[0].a_fazer]).toEqual(['pronto', ['saiu', 'entregue']]);
      expect((await comoEsta(r, corrida)).recados).toEqual(['Não consegui mudar a situação do pedido no Painel. Tento de novo sozinho.']);
      expect((await b.s.lista.ver(r.presidente, null, depois(10))).pedidos[0].situacao).toBe('chamada');
      falha.mockRestore();
      expect((await b.s.rotina.volta(depois(11), r.t)).refeitas).toBe(1);
      expect([(await r.noBanco(pedido)).status, (await comoEsta(r, corrida)).recados]).toEqual(['entregue', []]);
    });

    it('o pedido cancelado, ou que alguém da casa levou, com a corrida a caminho: a tela manda cancelar a corrida', async () => {
      const { r, pedido, corrida } = await uma();
      await r.q(`update pedido_externo set status = 'cancelado' where id = $1`, [pedido]);
      expect((await comoEsta(r, corrida)).recados).toEqual(['O pedido foi cancelado. Cancele a corrida.']);
      const ana = await r.entregador('Ana', 'c');
      await r.q(`update pedido_externo set status = 'despachado', entregador_id = $2, entregador_nome = 'Ana' where id = $1`, [pedido, ana]);
      expect((await comoEsta(r, corrida)).recados).toEqual(['Alguém da casa já levou o pedido. Cancele a corrida.']);
    });

    it('a lista: a loja de cada um, os dias e os valores de quem vê', async () => {
      const { r, corrida } = await uma();
      expect(await recusado(b.s.corridas.lista(r.presidente, null, { dias: '8' }, AGORA))).toMatchObject({ status: 400 });
      expect((await b.s.corridas.lista(r.gerente, r.lojas.n, {}, AGORA)).corridas).toEqual([]);
      const semValores = await r.pessoa('Vera', 'gerente', { unidade: r.lojas.c });
      expect((await b.s.corridas.lista(semValores, r.lojas.c, { dias: '7' }, AGORA)).corridas).toMatchObject([{ id: corrida, centavos: null, taxa: null, quem: 'Helena' }]);
      // A corrida sem fim aparece sempre; a que acabou sai quando o período passa.
      expect((await b.s.corridas.lista(r.presidente, null, { dias: '7' }, depois(60 * 24 * 9))).total).toBe(1);
      await r.q(`update entrega_fora_corrida set fim_em = now(), cancelou_em = now() where id = $1`, [corrida]);
      expect((await b.s.corridas.lista(r.presidente, null, { dias: '7' }, depois(60 * 24 * 9))).total).toBe(0);
    });

    it('a página do pedido e o aviso ao cliente dizem quem leva, a que horas e o que ele pede na porta', async () => {
      const { r, pedido, externo } = await uma({ mais: { rastreio_token: randomUUID().replace(/-/g, '') } });
      const { rastreio_token: token } = await r.noBanco(pedido);
      await avisar(r, externo, 'ASSIGN_DRIVER', depois(2), { workerName: 'Jorge Lima' });
      expect(await b.s.entregador.rastreioPublico(token)).not.toHaveProperty('deFora');
      await avisar(r, externo, 'DISPATCHED', depois(8));
      expect(await b.s.entregador.rastreioPublico(token)).toMatchObject({ deFora: { servico: 'iFood', nome: 'Jorge', url: expect.stringContaining('https://acompanhe.ifood.test/') } });
      const dele = (agora: Date) => corridaDoPedido(b.db, r.t, pedido, agora);
      expect(await dele(depois(8))).toMatchObject({ servico: 'iFood', nome: 'Jorge', chegaEm: as('20:29'), codigo: '0318' });
      // A hora que já passou, ou está em cima, não é prometida.
      expect((await dele(as('20:27')))?.chegaEm).toBeNull();
      await avisar(r, externo, 'DELIVERY_RETURNED_TO_ORIGIN', depois(30));
      expect(await dele(depois(8))).toBeNull();
    });

    it('o que ele não conseguiu entregar: a página e o atendente deixam de dizer que está a caminho, até alguém levar de novo', async () => {
      const { r, pedido, externo } = await uma({ mais: { rastreio_token: randomUUID().replace(/-/g, ''), codigo_entrega: '4821' } });
      const { rastreio_token: token } = await r.noBanco(pedido);
      const pagina = async () => (await b.s.entregador.rastreioPublico(token)) as any;
      const voltaram = async () => Object.fromEntries([...(await pedidosQueVoltaram(b.db, r.t, [pedido, randomUUID()]))].map(([id, v]) => [id, v.naLoja]));
      await avisar(r, externo, 'DISPATCHED', depois(8));
      expect([await voltaram(), (await pagina()).statusLabel]).toEqual([{}, 'a caminho']);
      await avisar(r, externo, 'DELIVERY_RETURNING_TO_ORIGIN', depois(20));
      expect(await voltaram()).toEqual({ [pedido]: false });
      expect(await pagina()).toMatchObject({ statusLabel: 'voltando para a loja', volta: { naLoja: false }, codigoEntrega: null });
      expect(await pagina()).not.toHaveProperty('deFora');
      await avisar(r, externo, 'DELIVERY_RETURNED_TO_ORIGIN', depois(30));
      expect(await voltaram()).toEqual({ [pedido]: true });
      expect(await pagina()).toMatchObject({ statusLabel: 'voltou para a loja', volta: { naLoja: true }, codigoEntrega: null });
      // De outra empresa, nada; com a peça desligada, também não, sem ler o banco.
      expect((await pedidosQueVoltaram(b.db, randomUUID(), [pedido])).size).toBe(0);
      const ligada = process.env.ENTREGADOR_DE_FORA;
      delete process.env.ENTREGADOR_DE_FORA;
      try {
        expect((await pedidosQueVoltaram({ execute: () => { throw new Error('não era para ler'); } } as any, r.t, [pedido])).size).toBe(0);
      } finally {
        process.env.ENTREGADOR_DE_FORA = ligada;
      }
      // Alguém da casa levou: volta ao de sempre, com o código.
      const ana = await r.entregador('Ana', 'c');
      await r.q(`update pedido_externo set entregador_id = $2, entregador_nome = 'Ana' where id = $1`, [pedido, ana]);
      expect(await voltaram()).toEqual({});
      expect(await pagina()).toMatchObject({ codigoEntrega: '4821' });
      expect(await pagina()).not.toHaveProperty('volta');
    });
  });

  describe('sem chamar ninguém', () => {
    it('o gerente pede, o presidente vê quem pediu e o valor, e o chamado dele fecha o pedido do gerente', async () => {
      const { r, p } = await aNoiteDoDesenho(b);
      await r.ifoodNa('n');
      await b.s.precos.pedir(r.gerente, r.lojas.n, {}, AGORA);
      const q = de(await b.s.lista.ver(r.gerente, r.lojas.n, AGORA), 209).ofertas[0];
      expect(await b.s.chamar.pedir(r.gerente, r.lojas.n, { pedidoId: p['209'], precoId: q.precoId }, AGORA)).toEqual({ ok: true, jaFoi: false });
      expect(await b.s.chamar.pedir(r.gerente, r.lojas.n, { pedidoId: p['209'], precoId: q.precoId }, AGORA)).toEqual({ ok: true, jaFoi: true });
      expect(await recusado(b.s.chamar.pedir(r.gerente, r.lojas.n, { pedidoId: p['318'], precoId: q.precoId }, AGORA))).toMatchObject({ status: 404 });
      const visto = de(await b.s.lista.ver(r.presidente, null, AGORA), 209);
      expect(visto.recado).toMatchObject({ tipo: 'pedir', quem: 'Marcos', centavos: 890, precoId: q.precoId });
      expect(b.ele.das('chamar')).toEqual([]);
      await b.s.chamar.chamar(r.presidente, null, corpoDe(p['209'], q), AGORA);
      const depoisDele = de(await b.s.lista.ver(r.presidente, null, AGORA), 209);
      expect([depoisDele.recado, depoisDele.situacao]).toEqual([null, 'chamada']);
      expect(await r.corridas()).toMatchObject([{ pedida_por_nome: 'Marcos', quem_nome: 'Helena' }]);
    });

    it('"Agora não" fecha o pedido do gerente, e o pedido que saiu leva o recado dele junto', async () => {
      const r = await semNinguem();
      const [um, dois] = [await r.pedido({ km: 2 }), await r.pedido({ km: 2.2 })];
      for (const id of [um, dois]) await b.s.chamar.pedir(r.presidente, null, { pedidoId: id, precoId: (await precoDe(r, id)).precoId }, AGORA);
      expect(await b.s.chamar.fecharRecado(r.presidente, null, { pedidoId: um })).toEqual({ ok: true, jaFoi: false });
      expect(await b.s.chamar.fecharRecado(r.presidente, null, { pedidoId: um })).toEqual({ ok: true, jaFoi: true });
      await r.q(`update pedido_externo set status = 'cancelado' where id = $1`, [dois]);
      await b.s.rotina.volta(AGORA, r.t);
      expect(await r.q('select pedido_id, fim from entrega_fora_recado where tenant_id = $1 order by criado_em', [r.t])).toEqual([{ pedido_id: um, fim: 'nao' }, { pedido_id: dois, fim: 'saiu' }]);
    });

    it('esperar alguém da casa: o Regem para de propor, e o cliente recebe a hora nova uma vez', async () => {
      const { r, p } = await aNoiteDoDesenho(b);
      await b.s.precos.pedir(r.presidente, null, {}, AGORA);
      const espera = await b.s.chamar.esperar(r.presidente, null, { pedidoId: p['318'], colaboradorId: r.casa.Rita, avisarCliente: true }, AGORA);
      expect(espera).toEqual({ ok: true, entregador: 'Rita', chega: as('20:50').toISOString(), aviso: { saiu: true, motivo: null } });
      expect(b.s.mensagens).toHaveLength(1);
      expect(b.s.mensagens[0].texto).toContain('vai chegar por volta das 20h50');
      const lista = await b.s.lista.ver(r.presidente, null, AGORA);
      expect(de(lista, 318)).toMatchObject({ situacao: 'casa', recado: { tipo: 'esperar', colaborador: 'Rita' }, daCasa: { nome: 'Rita', atrasoMin: 5 } });
      // A Rita fica ocupada com ele: os outros pedidos dela contam isso.
      expect(horaDe(de(lista, 321).daCasa?.chega) ?? 'ninguém').not.toBe('20:52');
      b.ele.chamadas = [];
      await b.s.precos.pedir(r.presidente, null, {}, depois(5));
      expect(b.ele.chamadas.some((c) => c.caminho.includes(String(-12 + 2.1 / (1.3 * ((6371 * Math.PI) / 180)))))).toBe(false);
      expect(await recusado(b.s.chamar.esperar(r.presidente, null, { pedidoId: p['321'], colaboradorId: r.casa.Bruno, avisarCliente: false }, AGORA))).toMatchObject({ code: 'NAO_ESTA_NA_LOJA' });
      expect(await recusado(b.s.chamar.esperar(r.presidente, null, { pedidoId: p['321'], colaboradorId: r.casa['Léo'], avisarCliente: false }, AGORA))).toMatchObject({ code: 'NAO_ESTA_NA_LOJA' });
      expect(await b.s.chamar.fecharRecado(r.presidente, null, { pedidoId: p['318'] })).toMatchObject({ jaFoi: false });
      expect(de(await b.s.lista.ver(r.presidente, null, AGORA), 318).situacao).toBe('fora');
    });

    it('o pedido a receber: o Pix é oferecido uma vez, e só quando ninguém da casa chega a tempo', async () => {
      const { r, p } = await aNoiteDoDesenho(b);
      expect(await recusado(b.s.chamar.oferecerPix(r.presidente, null, { pedidoId: p['316'] }, AGORA))).toMatchObject({ code: 'TEM_DA_CASA' });
      expect(await recusado(b.s.chamar.oferecerPix(r.presidente, null, { pedidoId: p['318'] }, AGORA))).toMatchObject({ code: 'JA_PAGO' });
      const s = await semNinguem();
      const id = await s.pedido({ receber: 'dinheiro' });
      expect(await b.s.chamar.oferecerPix(s.presidente, null, { pedidoId: id }, AGORA)).toEqual({ saiu: true, jaFoi: false, motivo: null });
      expect(b.s.mensagens).toHaveLength(1);
      expect(b.s.mensagens[0].texto).toContain('pagar agora no Pix');
      // O registro do aviso é gravado logo depois do envio.
      for (let i = 0; i < 40 && !(await s.q(`select 1 from pedido_envio where pedido_id = $1 and acao = 'oferta_pix'`, [id])).length; i++) await new Promise((ok) => setTimeout(ok, 50));
      expect(await b.s.chamar.oferecerPix(s.presidente, null, { pedidoId: id }, AGORA)).toMatchObject({ saiu: false, jaFoi: true });
      await b.s.ajustes.salvar(s.presidente, { oferecerPix: false });
      expect(await recusado(b.s.chamar.oferecerPix(s.presidente, null, { pedidoId: id }, AGORA))).toMatchObject({ code: 'PIX_DESLIGADO' });
      expect(b.s.mensagens).toHaveLength(1);
    });
  });

  describe('os ajustes e o serviço', () => {
    it('nascem os de fábrica, só o presidente muda, e só o que veio', async () => {
      const r = await b.rede();
      const fabrica = { esperaMin: 0, oferecerPix: true, tetoPedido: 1500, tetoDia: 6000, juntar: true, escolha: 'barato' };
      expect(await b.s.ajustes.ler(r.presidente, null)).toMatchObject({ podeMudar: true, valores: fabrica, deFabrica: fabrica, lojas: [{ servico: { ligado: false, resposta: 'nao_conferido' } }, { servico: { ligado: false } }] });
      expect(await b.s.ajustes.salvar(r.presidente, { tetoDia: 10000 })).toEqual({ valores: { ...fabrica, tetoDia: 10000 } });
      expect(await b.s.ajustes.salvar(r.presidente, { esperaMin: 5 })).toEqual({ valores: { ...fabrica, tetoDia: 10000, esperaMin: 5 } });
      for (const errado of [{}, { tetoPedido: 1600 }, { tetoDia: null }, { oferecerPix: 'sim' }, { juntar: 'sim' }, { escolha: 'o melhor' }, { lalamove: true }]) expect(await recusado(b.s.ajustes.salvar(r.presidente, errado))).toMatchObject({ status: 400 });
      expect(await recusado(b.s.ajustes.salvar(r.gerente, { tetoDia: 4000 }))).toMatchObject({ status: 403 });
      expect(await b.s.ajustes.ler(r.gerente, r.lojas.n)).toMatchObject({ podeMudar: false, lojas: [{ nome: 'Loja Norte' }] });
      expect(await r.trilha('mudou_ajustes_do_entregador_de_fora')).toEqual([{ de: { tetoDia: 6000 }, para: { tetoDia: 10000 } }, { de: { esperaMin: 0 }, para: { esperaMin: 5 } }]);
    });

    it('"Já contratei" liga só com a resposta do iFood; sem o contrato, diz; a falta de resposta não desliga quem já estava ligado', async () => {
      const r = await b.rede();
      const conferir = async () => (await b.s.ajustes.conferirServico(r.presidente, null, { unidadeId: r.lojas.c })).servico;
      b.ele.responde.preco = recusaDele('MerchantEasyDeliveryDisabled');
      expect(await conferir()).toMatchObject({ ligado: false, resposta: 'sem_servico', motivo: 'O Sob Demanda não está ligado para esta loja no Portal do Parceiro.' });
      b.ele.responde.preco = () => ({ status: 403, corpo: {} });
      expect(await conferir()).toMatchObject({ ligado: false, resposta: 'sem_servico', motivo: 'O iFood ainda não liberou a entrega Sob Demanda para esta loja no Regem.' });
      b.ele.responde.preco = semResposta;
      expect(await conferir()).toMatchObject({ ligado: false, resposta: 'nao_respondeu' });
      b.ele.responde = {};
      expect(await conferir()).toMatchObject({ ligado: true, resposta: 'pronto', motivo: null });
      b.ele.responde.preco = semResposta;
      expect(await conferir()).toMatchObject({ ligado: true, resposta: 'nao_respondeu' });
      // Nada foi chamado: só preços.
      expect(b.ele.chamadas.every((c) => c.metodo === 'GET')).toBe(true);
      expect(await recusado(b.s.ajustes.conferirServico(r.gerente, r.lojas.n, { unidadeId: r.lojas.n }))).toMatchObject({ status: 403 });
      expect(await recusado(b.s.ajustes.conferirServico(r.presidente, null, { unidadeId: randomUUID() }))).toMatchObject({ status: 404 });
      expect((await b.s.ajustes.desligarServico(r.presidente, null, { unidadeId: r.lojas.c })).servico).toMatchObject({ ligado: false, resposta: 'nao_conferido' });
    });

    it('sem o serviço ligado, nenhum preço é pedido e ninguém é chamado; sem o iFood na loja, diz', async () => {
      const r = await b.rede();
      const id = await r.pedido();
      expect((await b.s.precos.pedir(r.presidente, null, {}, AGORA)).perguntou).toBe(0);
      expect(await recusado(b.s.precos.pedir(r.presidente, null, { pedidoId: id }, AGORA))).toMatchObject({ code: 'SEM_SERVICO' });
      expect(b.ele.chamadas).toEqual([]);
      await r.q('update integracao set ativo = false where tenant_id = $1', [r.t]);
      expect((await b.s.ajustes.conferirServico(r.presidente, null, { unidadeId: r.lojas.c })).servico).toMatchObject({ ligado: false, motivo: 'Esta loja ainda não está ligada ao iFood no Regem.' });
      // O serviço desligado com uma corrida na rua: ela continua até o fim.
      await r.q('update integracao set ativo = true where tenant_id = $1', [r.t]);
      await r.ligarIfood('c');
      const corrida = await chamar(r, id);
      await b.s.ajustes.desligarServico(r.presidente, null, { unidadeId: r.lojas.c });
      expect(await avisar(r, await externoDe(r, corrida.id), 'DISPATCHED', depois(8))).toBe('feito');
      expect((await r.noBanco(id)).status).toBe('despachado');
    });
  });

  describe('a Lalamove (mig 669)', () => casosDaLalamove(() => b));

  it('a viagem do teste é a das contas', () => expect([viagem(2.1), viagem(1.2)]).toEqual([9, 7]));
});
