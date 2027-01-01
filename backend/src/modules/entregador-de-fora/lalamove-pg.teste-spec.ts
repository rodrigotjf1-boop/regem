// SÓ PARA SPECS (o jest só roda `.spec.ts`) — A LALAMOVE COMO SEGUNDO SERVIÇO (EF3), dentro do banco de `entregador-de-fora-pg.spec.ts` (ERR-451): os
// dois preços lado a lado, o chamado, a corrida lida a cada minuto, o teto que soma os dois e a credencial que só o console vê.
import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { corridaDoPedido } from './corrida-do-pedido.leitura';
import { AGORA, aKm, as, avisoDele, CHAVE_DELA, depois, erroDela, horaDe, LalamoveDeMentira, PIN, recusado, semConexao, semResposta, type Bancada, type Rede } from './entregador-de-fora.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const SEM_CREDITO = 'Acabou o crédito desta loja na Lalamove. Recarregue a carteira no painel da Lalamove.';

export function casosDaLalamove(banca: () => Bancada): void {
  let b: Bancada;
  beforeEach(() => {
    b = banca();
    b.ela.limpar();
  });

  /** Uma loja sem ninguém da casa, com os dois serviços ligados. */
  const comOsDois = async (o: { ifood?: boolean } = {}): Promise<Rede> => {
    const r = await b.rede();
    if (o.ifood !== false) await r.ligarIfood('c');
    await r.ligarLalamove('c');
    return r;
  };
  const ver = (r: Rede, agora = AGORA) => b.s.lista.ver(r.presidente, null, agora);
  const naLista = async (r: Rede, id: string, agora = AGORA) => (await ver(r, agora)).pedidos.find((p) => p.id === id)!;
  const precos = async (r: Rede, pedidoId: string, agora = AGORA) => {
    b.ele.agora = b.ela.agora = agora;
    return (await b.s.precos.pedir(r.presidente, null, { pedidoId }, agora)).lista.pedidos.find((p) => p.id === pedidoId)!;
  };
  const daLala = (p: any) => p.ofertas.find((o: any) => o.servico === 'Lalamove');
  const corpoDe = (pedidoId: string, q: any, mais: Record<string, unknown> = {}) => ({ chave: randomUUID(), pedidoId, precoId: q.precoId, centavos: q.centavos, pin: PIN, ...mais });
  const chamar = async (r: Rede, pedidoId: string, agora = AGORA) => (await b.s.chamar.chamar(r.presidente, null, corpoDe(pedidoId, daLala(await precos(r, pedidoId, agora))), agora)).corrida;
  const comoEsta = async (r: Rede, corrida: string, agora = AGORA) => (await b.s.corridas.lista(r.presidente, null, {}, agora)).corridas.find((c) => c.id === corrida)!;
  const volta = (r: Rede, agora: Date) => b.s.rotina.volta(agora, r.t);
  const uma = async (o: Record<string, unknown> = {}) => {
    const r = await comOsDois();
    const pedido = await r.pedido({ numero: 318, taxa: 7, ifood: [1100, 15], lalamove: 980, ...o });
    const corrida = (await chamar(r, pedido)).id;
    const externo = (await r.corridas())[0].externo_id as string;
    return { r, pedido, corrida, externo };
  };

  describe('os dois preços', () => {
    it('os dois a tempo: o mais barato primeiro, e a hora da Lalamove é conta do Regem; a loja que prefere o que chega antes muda a ordem', async () => {
      const r = await comOsDois();
      const id = await r.pedido({ numero: 318, ifood: [1100, 15], lalamove: 980 });
      const p = await precos(r, id);
      expect([p.situacao, p.ofertas.map((o) => [o.servico, o.centavos, horaDe(o.naLoja), horaDe(o.chega), o.ok, o.cabe, o.estimada])]).toEqual([
        // 15 minutos até a loja, enquanto ela não tem 5 corridas medidas, e 9 de viagem.
        'fora', [['Lalamove', 980, '20:29', '20:38', true, true, true], ['iFood', 1100, null, '20:29', true, true, false]],
      ]);
      await b.s.ajustes.salvar(r.presidente, { escolha: 'primeiro' });
      expect((await naLista(r, id)).ofertas.map((o) => o.servico)).toEqual(['iFood', 'Lalamove']);

      // Na pergunta vai o endereço, e nada de quem pediu.
      const [q] = b.ela.das('preco');
      expect(q.corpo.data).toMatchObject({ serviceType: 'LALAPRO', language: 'pt_BR', isRouteOptimized: false });
      expect(q.corpo.data.stops.map((s: any) => [typeof s.coordinates.lat, typeof s.coordinates.lng])).toEqual([['string', 'string'], ['string', 'string']]);
      expect(q.corpo.data.stops[1].address).toBe('Rua das Andorinhas, 318, Centro, Cidade do Teste - SP, 01000000');
      expect(semSorteio(q.corpo)).not.toMatch(/Inventado|Cliente|1190000|4800|48\.00/);
      // Na tela aberta, as cidades não são perguntadas de novo, nem os preços antes da hora.
      expect((await b.s.precos.pedir(r.presidente, null, {}, depois(1))).perguntou).toBe(0);
      b.ele.agora = b.ela.agora = depois(5);
      expect((await b.s.precos.pedir(r.presidente, null, {}, depois(5))).perguntou).toBe(1);
      expect([b.ela.das('cidades').length, b.ela.das('preco').length, b.ela.das('chamar').length]).toEqual([1, 2, 0]);
    });

    it('com 5 corridas da loja, o tempo até ela é o medido', async () => {
      const r = await comOsDois();
      for (const min of [7, 8, 9, 30, 6])
        await r.q(
          `insert into entrega_fora_corrida (tenant_id, unidade_id, servico, chave, dia, cotacao_id, aprovado_centavos, centavos, prev_chega_em, pediu_em, pegou_em, fim_em, entregou_em)
           values ($1, $2, 'lalamove', gen_random_uuid(), '2027-09-10', 'x', 900, 900, $3, $3, $3::timestamptz + make_interval(mins => $4), $3::timestamptz + interval '1 hour', $3::timestamptz + interval '1 hour')`,
          [r.t, r.lojas.c, as('20:00', '2027-09-10').toISOString(), min],
        );
      const id = await r.pedido({ lalamove: 980 });
      const q = daLala(await precos(r, id));
      expect([horaDe(q.naLoja), horaDe(q.chega)]).toEqual(['20:22', '20:31']);
    });

    it('um recusa e o outro dá preço: a lista segue com o que deu, e diz por que o outro não', async () => {
      const r = await comOsDois();
      const id = await r.pedido({ ifood: [1100, 15] });
      b.ela.responde.preco = erroDela(422, 'ERR_OUT_OF_SERVICE_AREA');
      const p = await precos(r, id);
      expect([p.situacao, p.ofertas.map((o) => o.servico), p.semPreco, p.recusas]).toEqual(['fora', ['iFood'], null, [{ servico: 'Lalamove', motivo: 'A Lalamove não entrega neste endereço.' }]]);
    });

    it('a carteira vazia: a frase manda recarregar, e o serviço continua ligado', async () => {
      const r = await comOsDois({ ifood: false });
      const id = await r.pedido();
      b.ela.responde.preco = erroDela(402, 'ERR_INSUFFICIENT_CREDIT');
      const p = await precos(r, id);
      expect([p.situacao, p.semPreco?.motivo]).toEqual(['sem_preco', SEM_CREDITO]);
      const loja = (await b.s.ajustes.ler(r.presidente, null)).lojas.find((l) => l.id === r.lojas.c)!;
      expect(loja.servicos.map((s) => [s.nome, s.ligado, s.motivo])).toEqual([['iFood', false, null], ['Lalamove', true, SEM_CREDITO]]);
      // Recarregou: o preço seguinte tira o aviso.
      b.ela.responde = {};
      expect(daLala(await precos(r, id, depois(5)))).toBeTruthy();
      expect((await b.s.ajustes.ler(r.presidente, null)).lojas.find((l) => l.id === r.lojas.c)!.servicos[1].motivo).toBeNull();
    });
  });

  describe('chamar', () => {
    it('com o PIN: o corpo da documentação, só o que o entregador precisa, e o código da corrida para achar no painel dela', async () => {
      const r = await comOsDois();
      const id = await r.pedido({ numero: 318, ifood: [1100, 15], lalamove: 980 });
      const corpo = corpoDe(id, daLala(await precos(r, id)));
      const a = await b.s.chamar.chamar(r.presidente, null, corpo, AGORA);
      expect(a).toEqual({ jaFoi: false, corrida: { id: expect.any(String), situacao: 'procurando', centavos: 980, motivo: null, chega: as('20:38').toISOString() } });
      const [foi] = b.ela.das('chamar');
      expect(foi.corpo).toEqual({
        data: {
          quotationId: expect.stringMatching(/^cotacao-dela-/),
          sender: { stopId: expect.stringMatching(/-parada-0$/), name: 'Loja Centro', phone: '+551130000000' },
          recipients: [{ stopId: expect.stringMatching(/-parada-1$/), name: 'Cliente', phone: '+5511900000318' }],
          isPODEnabled: false, metadata: { corrida: a.corrida.id },
        },
      });
      // O segundo toque é a mesma corrida, e o iFood não foi chamado.
      expect((await b.s.chamar.chamar(r.presidente, null, { ...corpo, pin: undefined }, AGORA)).jaFoi).toBe(true);
      expect([b.ela.das('chamar').length, b.ele.das('chamar').length]).toEqual([1, 0]);
      const c = await comoEsta(r, a.corrida.id);
      expect(c).toMatchObject({ servico: 'Lalamove', situacao: 'procurando', centavos: 980, podeCancelar: true });
      expect(c.pedidos[0].rastreio).toMatch(/^https:\/\/acompanhe\.lalamove\.test\//);
      expect((await r.trilha('chamou_entregador_de_fora'))[0]).toMatchObject({ servico: 'lalamove', centavos: 980 });
    });

    it('a cotação vale 5 minutos: vencida, o Regem pede outra à Lalamove; mais cara, pede outra aprovação', async () => {
      const r = await comOsDois();
      const id = await r.pedido({ ifood: [800, 15], lalamove: 980 });
      const q = daLala(await precos(r, id));
      b.ele.agora = b.ela.agora = depois(6);
      const a = await b.s.chamar.chamar(r.presidente, null, corpoDe(id, q), depois(6));
      expect([a.corrida.situacao, b.ela.das('preco').length, b.ele.das('chamar').length]).toEqual(['procurando', 2, 0]);
      expect(b.ela.das('chamar')[0].corpo.data.quotationId).not.toBe((await r.q('select cotacao_id from entrega_fora_preco where id = $1', [q.precoId]))[0].cotacao_id);

      const outro = await r.pedido({ km: 2.4, lalamove: 980 });
      const antes = daLala(await precos(r, outro, depois(6)));
      b.ela.precos.clear(); // 13 reais, de fábrica
      b.ela.agora = depois(12);
      expect(await recusado(b.s.chamar.chamar(r.presidente, null, corpoDe(outro, antes), depois(12)))).toMatchObject({ status: 409, code: 'PRECO_MUDOU', details: { centavos: 1300 } });
      expect(b.ela.das('chamar')).toHaveLength(1);
    });

    it('a resposta que se perdeu vira dúvida: nunca sai outro chamado dela, e a pessoa confere no painel', async () => {
      const r = await comOsDois();
      const id = await r.pedido({ lalamove: 980 });
      const corpo = corpoDe(id, daLala(await precos(r, id)));
      b.ela.responde.chamar = semResposta;
      const a = await b.s.chamar.chamar(r.presidente, null, corpo, AGORA);
      expect(a.corrida.situacao).toBe('a_conferir');
      b.ela.responde = {};
      expect((await b.s.chamar.chamar(r.presidente, null, corpo, depois(1))).corrida).toEqual(a.corrida);
      expect(await recusado(b.s.chamar.chamar(r.presidente, null, { ...corpo, chave: randomUUID() }, depois(1)))).toMatchObject({ code: 'JA_TEM_CORRIDA' });
      for (const min of [1, 6, 20, 200]) await volta(r, depois(min));
      expect([b.ela.das('chamar').length, b.ela.das('ver').length, b.ela.das('cancelar').length]).toEqual([1, 0, 0]);
      expect((await ver(r)).lojas[0].gasto).toBe(980); // a dúvida conta no dinheiro do dia
      expect(await comoEsta(r, a.corrida.id, depois(1))).toMatchObject({ conferir: 'recebeu', podeCancelar: false, recados: [expect.stringMatching(/A resposta da Lalamove se perdeu.*painel da Lalamove.*Não chamo outra sozinho/)] });

      // Está lá: sem o número dela, quem diz o fim é a pessoa.
      const sim = (await b.s.corridas.conferir(r.presidente, null, a.corrida.id, { foi: 'sim' }, depois(2))).corrida;
      expect(sim).toMatchObject({ situacao: 'procurando', conferir: 'acabou', podeCancelar: false, recados: [expect.stringContaining('Não consigo acompanhar esta corrida')] });
      expect((await b.s.corridas.conferir(r.presidente, null, a.corrida.id, { foi: 'entregue' }, depois(30))).corrida.situacao).toBe('entregue');
      expect((await r.noBanco(id)).status).toBe('entregue');
    });

    it('um 500 e um 409 também são dúvida; a conexão que nem abriu e a recusa clara, não', async () => {
      const r = await comOsDois();
      await b.s.ajustes.salvar(r.presidente, { tetoDia: 10000 });
      const tentar = async (responde: any) => {
        const id = await r.pedido({ lalamove: 980 });
        const q = daLala(await precos(r, id));
        b.ela.responde.chamar = responde;
        const c = (await b.s.chamar.chamar(r.presidente, null, corpoDe(id, q), AGORA)).corrida;
        b.ela.responde = {};
        return [c.situacao, c.motivo, (await naLista(r, id)).corrida?.situacao ?? null];
      };
      expect(await tentar(() => ({ status: 500, corpo: null }))).toEqual(['a_conferir', null, 'a_conferir']);
      expect(await tentar(() => ({ status: 409, corpo: null }))).toEqual(['a_conferir', null, 'a_conferir']);
      expect(await tentar(() => ({ status: 201, corpo: { data: {} } }))).toEqual(['a_conferir', null, 'a_conferir']);
      expect(await tentar(semConexao)).toEqual(['recusada', 'A Lalamove não respondeu. Tente de novo daqui a pouco.', null]);
      expect(await tentar(erroDela(402, 'ERR_INSUFFICIENT_CREDIT'))).toEqual(['recusada', SEM_CREDITO, null]);
      expect(await tentar(erroDela(422, 'ERR_INVALID_QUOTATION_ID'))).toEqual(['recusada', 'O preço da Lalamove venceu. Peça outro.', null]);
      // Só as três dúvidas contam no dia.
      expect((await ver(r)).lojas[0].gasto).toBe(3 * 980);
    });

    it('o teto do dia soma os dois serviços, também em duas aprovações ao mesmo tempo', async () => {
      const r = await comOsDois();
      await b.s.ajustes.salvar(r.presidente, { tetoDia: 4000 });
      const ids = [await r.pedido({ km: 2, ifood: [1400, 15], lalamove: 1450 }), await r.pedido({ km: 2.2, ifood: [1400, 15], lalamove: 1450 }), await r.pedido({ km: 2.4, ifood: [1400, 15], lalamove: 1400 })];
      const de = (p: any, servico: string) => p.ofertas.find((o: any) => o.servico === servico);
      await b.s.chamar.chamar(r.presidente, null, corpoDe(ids[0], de(await precos(r, ids[0]), 'iFood')), AGORA);
      const corpos = [corpoDe(ids[1], de(await precos(r, ids[1]), 'iFood')), corpoDe(ids[2], de(await precos(r, ids[2]), 'Lalamove'))];
      const deram = await b.comTudoNaFila(
        (c) => c.query(`select pg_advisory_xact_lock(hashtext($1), 0)`, [`entregador-de-fora:${r.lojas.c}`]), 2, () => corpos.map((c) => b.s.chamar.chamar(r.presidente, null, c, AGORA)),
      );
      expect(deram.map((x) => (x.status === 'fulfilled' ? 'saiu' : x.reason.getResponse().code)).sort()).toEqual(['TETO_DO_DIA', 'saiu']);
      expect([b.ele.das('chamar').length + b.ela.das('chamar').length, (await r.corridas()).length, (await ver(r)).lojas[0].gasto]).toEqual([2, 2, 2800]);
      // O teto do pedido é o mesmo para os dois.
      await b.s.ajustes.salvar(r.presidente, { tetoPedido: 1200, tetoDia: 10000 });
      const caro = await r.pedido({ km: 2.6, lalamove: 1201 });
      expect(await recusado(b.s.chamar.chamar(r.presidente, null, corpoDe(caro, daLala(await precos(r, caro))), AGORA))).toMatchObject({ code: 'ACIMA_DO_TETO' });
    });
  });

  describe('a corrida, lida a cada minuto', () => {
    it('do chamado à porta: aceitou, pegou e entregou, com o nome de quem leva e o pedido pelo caminho de sempre', async () => {
      const { r, pedido, corrida, externo } = await uma();
      await volta(r, depois(1));
      expect(await comoEsta(r, corrida, depois(1))).toMatchObject({ situacao: 'procurando', entregador: null });
      b.ela.nomes.set('moto-1', 'Wagner Inventado da Silva');
      b.ela.mudar(externo, 'ON_GOING', 'moto-1');
      await volta(r, depois(2));
      expect(await comoEsta(r, corrida, depois(2))).toMatchObject({ situacao: 'vindo', entregador: 'Wagner', podeCancelar: true });
      expect((await r.noBanco(pedido)).status).toBe('pronto');
      await volta(r, depois(3)); // nada mudou: nenhum passo novo, e o nome não é perguntado de novo
      expect([(await r.q('select count(*)::int as n from entrega_fora_evento where corrida_id = $1', [corrida]))[0].n, b.ela.das('entregador').length]).toEqual([2, 1]);
      b.ela.mudar(externo, 'PICKED_UP', 'moto-1');
      await volta(r, depois(8));
      expect(await r.noBanco(pedido)).toMatchObject({ status: 'despachado', entregador_id: null });
      expect(await comoEsta(r, corrida, depois(8))).toMatchObject({ situacao: 'rua', podeCancelar: false });
      b.ela.mudar(externo, 'COMPLETED', 'moto-1');
      await volta(r, depois(18));
      const fim = await comoEsta(r, corrida, depois(20));
      expect(fim).toMatchObject({ situacao: 'entregue', centavos: 980, cobranca: 'valor', atrasoMin: 0, recados: [], conferir: null });
      expect([horaDe(fim.horas.aceitou), horaDe(fim.horas.pegou), horaDe(fim.horas.entregou)]).toEqual(['20:16', '20:22', '20:32']);
      expect(await r.noBanco(pedido)).toMatchObject({ status: 'entregue', entregador_id: null });
      // Acabou: ninguém lê mais.
      b.ela.chamadas = [];
      await volta(r, depois(21));
      expect(b.ela.chamadas).toEqual([]);
    });

    it('a leitura que perdeu um passo no meio chega ao mesmo lugar', async () => {
      const { r, pedido, corrida, externo } = await uma();
      b.ela.mudar(externo, 'COMPLETED', 'moto-1');
      await volta(r, depois(18));
      expect([(await comoEsta(r, corrida, depois(18))).situacao, (await r.noBanco(pedido)).status]).toEqual(['entregue', 'entregue']);
    });

    it('recusada pelos entregadores e sem ninguém a tempo: o pedido volta para os da casa, sem custo, e o iFood continua na tela', async () => {
      for (const situacao of ['REJECTED', 'EXPIRED']) {
        const { r, pedido, corrida, externo } = await uma();
        b.ela.mudar(externo, situacao);
        await volta(r, depois(3));
        expect(await comoEsta(r, corrida, depois(3))).toMatchObject({ situacao: 'ninguem', cobranca: 'nada' });
        const p = await naLista(r, pedido, depois(3));
        expect([p.situacao, p.ultimaCorrida, p.ofertas.some((o) => o.servico === 'iFood' && o.ok), (await ver(r, depois(3))).lojas[0].gasto]).toEqual([
          'fora', { id: corrida, servico: 'Lalamove', situacao: 'ninguem', motivo: expect.stringMatching(/Lalamove/) }, true, 0,
        ]);
      }
    });

    it('cancelada do lado dela depois do aceite: não se sabe se houve taxa, e conta no dia', async () => {
      const { r, corrida, externo } = await uma();
      b.ela.mudar(externo, 'ON_GOING', 'moto-1');
      await volta(r, depois(2));
      b.ela.mudar(externo, 'CANCELED', 'moto-1');
      await volta(r, depois(4));
      expect(await comoEsta(r, corrida, depois(4))).toMatchObject({ situacao: 'cancelada', cobranca: 'a_conferir', recados: ['Foi cancelada depois de um entregador aceitar. Confira no painel da Lalamove se houve taxa.'] });
      expect((await ver(r, depois(4))).lojas[0].gasto).toBe(980);
    });

    it('a situação que a documentação não tem é guardada, e não muda nada', async () => {
      const { r, corrida, externo } = await uma();
      b.ela.mudar(externo, 'SITUACAO_NOVA');
      await volta(r, depois(2));
      expect((await comoEsta(r, corrida, depois(2))).situacao).toBe('procurando');
      expect((await r.q('select nome from entrega_fora_evento where corrida_id = $1', [corrida])).map((x: any) => x.nome)).toContain('SITUACAO_NOVA');
    });

    it('o entregador desistiu e outro aceitou: os 5 minutos contam de novo, e a tela troca o nome', async () => {
      const { r, corrida, externo } = await uma();
      b.ela.nomes.set('moto-1', 'Wagner').set('moto-2', 'Ivone');
      b.ela.mudar(externo, 'ON_GOING', 'moto-1');
      await volta(r, depois(2));
      b.ela.mudar(externo, 'ASSIGNING_DRIVER');
      expect(await volta(r, depois(6))).toMatchObject({ desistiu: 0 });
      expect(await comoEsta(r, corrida, depois(6))).toMatchObject({ situacao: 'procurando', entregador: null, recados: ['O entregador desistiu. A Lalamove procura outro.'] });
      b.ela.mudar(externo, 'ON_GOING', 'moto-2');
      expect(await volta(r, depois(8))).toMatchObject({ desistiu: 0 });
      expect(await comoEsta(r, corrida, depois(8))).toMatchObject({ situacao: 'vindo', entregador: 'Ivone', recados: [] });
      expect(b.ela.das('cancelar')).toEqual([]);
    });

    it('ninguém aceitou em 5 minutos: o Regem cancela lá e confere na hora; quem aceitou no último instante fica', async () => {
      const { r, pedido, corrida } = await uma();
      expect((await volta(r, depois(5))).desistiu).toBe(0);
      expect((await volta(r, new Date(depois(5).getTime() + 1000))).desistiu).toBe(1);
      expect(b.ela.das('cancelar')).toHaveLength(1);
      expect(await comoEsta(r, corrida, depois(6))).toMatchObject({ situacao: 'ninguem', cobranca: 'nada' });
      expect([(await naLista(r, pedido, depois(6))).corrida, (await r.noBanco(pedido)).status]).toEqual([null, 'pronto']);

      const outra = await uma();
      b.ela.chamadas = [];
      b.ela.mudar(outra.externo, 'ON_GOING', 'moto-1');
      expect((await volta(outra.r, depois(6))).desistiu).toBe(0);
      expect([b.ela.das('cancelar').length, (await comoEsta(outra.r, outra.corrida, depois(6))).situacao]).toEqual([0, 'vindo']);
    });

    it('a pessoa cancela sem motivo da lista; 5 minutos depois do aceite, a Lalamove não deixa', async () => {
      const { r, corrida, externo } = await uma();
      b.ela.mudar(externo, 'ON_GOING', 'moto-1');
      await volta(r, depois(2));
      expect(await b.s.corridas.motivos(r.presidente, null, corrida, depois(3))).toEqual({ motivos: [], jaAceitou: true });
      const cancelar = (em: Date) => b.s.corridas.cancelar(r.presidente, null, corrida, { porque: 'Um da casa voltou' }, em);
      b.ela.responde.cancelar = () => ({ status: 409, corpo: { message: 'ERR_CANCELLATION_FORBIDDEN' } });
      expect(await recusado(cancelar(depois(3)))).toMatchObject({ code: 'NAO_CANCELOU', message: expect.stringContaining('até 5 minutos depois') });
      expect(await recusado(cancelar(depois(7.5)))).toMatchObject({ code: 'NAO_CANCELA_MAIS' });
      b.ela.responde = {};
      expect((await cancelar(depois(4))).corrida).toMatchObject({ situacao: 'cancelada', cancelouPor: 'Helena', motivo: 'Um da casa voltou' });
      // No iFood, o motivo continua obrigatório.
      await r.ligarIfood('c');
      const id = await r.pedido({ km: 3 });
      const p = await precos(r, id);
      const doIfood = (await b.s.chamar.chamar(r.presidente, null, corpoDe(id, p.ofertas.find((o) => o.servico === 'iFood')), AGORA)).corrida.id;
      expect(await recusado(b.s.corridas.cancelar(r.presidente, null, doIfood, { porque: 'Um da casa voltou' }, depois(1)))).toMatchObject({ code: 'MOTIVO_INVALIDO' });
    });

    it('o total que subiu no caminho conta no dia e vira recado; ela sem resposta, ou sem a corrida, não muda nada sozinha', async () => {
      const { r, corrida, externo } = await uma();
      b.ela.corridas.get(externo)!.total = 1180;
      await volta(r, depois(2));
      expect(await comoEsta(r, corrida, depois(2))).toMatchObject({ centavos: 1180, recados: ['A Lalamove cobrou mais do que o preço aprovado. Confira no painel da Lalamove.'] });
      expect((await ver(r, depois(2))).lojas[0].gasto).toBe(1180);
      b.ela.responde.ver = semResposta;
      await volta(r, depois(3));
      expect((await comoEsta(r, corrida, depois(3))).situacao).toBe('procurando');
      b.ela.responde.ver = () => ({ status: 404, corpo: { message: 'ERR_ORDER_NOT_FOUND' } });
      await volta(r, depois(4));
      expect(await comoEsta(r, corrida, depois(4))).toMatchObject({ situacao: 'procurando', recados: expect.arrayContaining([expect.stringContaining('não tem esta corrida')]) });
    });

    it('o aviso do iFood não mexe na corrida da Lalamove, nem na dúvida dela', async () => {
      const r = await comOsDois();
      const id = await r.pedido({ lalamove: 980 });
      const q = daLala(await precos(r, id));
      b.ela.responde.chamar = semResposta;
      const c = (await b.s.chamar.chamar(r.presidente, null, corpoDe(id, q), AGORA)).corrida.id;
      const ligacao = (await b.s.porta.ligacao(r.t, r.lojas.c))!;
      expect(await b.s.passos.aviso(ligacao, avisoDele(`ifood-${randomUUID()}`, 'PLACED'), AGORA)).toBe('nao');
      expect((await comoEsta(r, c)).situacao).toBe('a_conferir');
    });
  });

  describe('dois pedidos na mesma corrida', () => {
    /** O 318 e o 321 do protótipo: 980 e 1010 sozinhos, 1290 os dois. */
    const osDois = async (o: { centavos?: number; ele?: Record<string, unknown>; outro?: Record<string, unknown>; loja?: 'c' | 'n' } = {}) => {
      const loja = o.loja ?? 'c';
      const r = await b.rede();
      await r.ligarLalamove(loja);
      const a = await r.pedido({ loja, numero: 318, km: 2.1, taxa: 8, lalamove: 980, ...o.ele });
      const c = await r.pedido({ loja, numero: 321, km: 2.6, taxa: 8, prometido: '20:50', lalamove: 1010, ...o.outro });
      b.ela.precos.set(LalamoveDeMentira.caminho(aKm(loja, 2.1), aKm(loja, 2.6)), o.centavos ?? 1290);
      return { r, a, c };
    };
    const pedirPrecos = (r: Rede, agora = AGORA) => {
      b.ele.agora = b.ela.agora = agora;
      return b.s.precos.pedir(r.presidente, null, {}, agora);
    };
    const corpoDosDois = (j: any, mais: Record<string, unknown> = {}) => ({ chave: randomUUID(), pedidoId: j.pedidos[0], junto: j.pedidos[1], precoId: j.precoId, centavos: j.centavos, pin: PIN, ...mais });
    const chamarOsDois = async (o: Parameters<typeof osDois>[0] = {}) => {
      const { r, a, c } = await osDois(o);
      const [j] = (await pedirPrecos(r)).lista.juntos;
      const { corrida } = await b.s.chamar.chamar(r.presidente, null, corpoDosDois(j), AGORA);
      return { r, a, c, corrida: corrida.id, externo: (await r.corridas())[0].externo_id as string };
    };

    it('do mesmo bairro, os dois a tempo e mais barato que separados: o preço dos dois, com a hora de cada um', async () => {
      const { r, a, c } = await osDois();
      const { perguntou, lista } = await pedirPrecos(r);
      expect(perguntou).toBe(3); // cada um, e os dois
      expect(lista.juntos).toEqual([
        {
          precoId: expect.any(String), lojaId: r.lojas.c, servico: 'Lalamove', pedidos: [a, c], centavos: 1290, separados: 1990,
          naLoja: as('20:29').toISOString(), chega: [as('20:38').toISOString(), as('20:42').toISOString()], valeAte: depois(5).toISOString(),
        },
      ]);
      // O preço dos dois não vira o preço de um.
      expect(lista.pedidos.map((p) => [p.numero, p.situacao, p.ofertas.map((o) => o.centavos)])).toEqual([['318', 'fora', [980]], ['321', 'fora', [1010]]]);
      const q = b.ela.das('preco')[2].corpo.data;
      expect([q.isRouteOptimized, q.stops.map((s: any) => s.address.split(',').slice(0, 2).join(','))]).toEqual([false, [expect.any(String), 'Rua das Andorinhas, 318', 'Rua das Andorinhas, 321']]);
      // A tela aberta não pergunta de novo antes da hora; "Pedir outro preço" de um deles também traz o dos dois.
      expect((await pedirPrecos(r, depois(1))).perguntou).toBe(0);
      b.ela.chamadas = [];
      await precos(r, a, depois(5));
      expect(b.ela.das('preco').map((x) => x.corpo.data.stops.length)).toEqual([2]);
      await precos(r, c, depois(5));
      expect(b.ela.das('preco').map((x) => x.corpo.data.stops.length)).toEqual([2, 2, 3]);
    });

    it('quando não junta: mais caro que separados, acima do teto, outro bairro, desligado nos ajustes, ou só com o iFood', async () => {
      const juntos = async (o: Parameters<typeof osDois>[0], arruma: (r: Rede) => unknown = () => undefined) => {
        const { r } = await osDois(o);
        await arruma(r);
        b.ela.chamadas = [];
        const { lista } = await pedirPrecos(r);
        return [lista.juntos.length, b.ela.das('preco').length];
      };
      expect(await juntos({})).toEqual([1, 3]);
      // O bairro escrito de outro jeito é o mesmo.
      expect(await juntos({ outro: { mais: { endereco_bairro: '  CENTRÔ ' } } })).toEqual([1, 3]);
      expect(await juntos({ centavos: 1990, ele: { lalamove: 900 }, outro: { lalamove: 1090 } })).toEqual([0, 3]);
      expect(await juntos({ centavos: 1501 })).toEqual([0, 3]);
      expect(await juntos({ outro: { mais: { endereco_bairro: 'Jardim Velho' } } })).toEqual([0, 2]);
      expect(await juntos({ outro: { mais: { endereco_cidade: 'Outra Cidade' } } })).toEqual([0, 2]);
      expect(await juntos({ outro: { receber: 'dinheiro' } })).toEqual([0, 1]);
      // A segunda porta ficaria depois da hora, nas duas ordens: sozinhos, os dois chegam.
      expect(await juntos({ ele: { prometido: '20:39' }, outro: { prometido: '20:41' } })).toEqual([0, 2]);
      expect(await juntos({}, (r) => b.s.ajustes.salvar(r.presidente, { juntar: false }))).toEqual([0, 2]);
      expect(await juntos({}, async (r) => {
        await r.ligarIfood('c');
        await b.s.ajustes.desligarServico(r.presidente, null, { unidadeId: r.lojas.c }, 'lalamove');
      })).toEqual([0, 0]);
    });

    it('chama os dois com um PIN e um preço só: cada cliente com a hora dele, e o dia conta uma corrida', async () => {
      const { r, a, c } = await osDois();
      const [j] = (await pedirPrecos(r)).lista.juntos;
      const corpo = corpoDosDois(j);
      const feita = await b.s.chamar.chamar(r.presidente, null, corpo, AGORA);
      expect(feita).toEqual({ jaFoi: false, corrida: { id: expect.any(String), situacao: 'procurando', centavos: 1290, motivo: null, chega: as('20:42').toISOString() } });
      const { data } = b.ela.das('chamar')[0].corpo;
      expect([data.sender.stopId, ...data.recipients.map((x: any) => x.stopId)].map((x: string) => x.slice(-8))).toEqual(['parada-0', 'parada-1', 'parada-2']);
      expect(data.recipients.map((x: any) => x.phone)).toEqual(['+5511900000318', '+5511900000321']);

      const lista = await ver(r);
      expect(lista.pedidos.map((p) => [p.numero, p.situacao, p.corrida?.id === feita.corrida.id, horaDe(p.corrida?.chega)])).toEqual([['318', 'chamada', true, '20:38'], ['321', 'chamada', true, '20:42']]);
      expect([lista.juntos, lista.lojas[0].gasto, lista.lojas[0].corridas]).toEqual([[], 1290, 1]);
      expect(await comoEsta(r, feita.corrida.id)).toMatchObject({ pedidos: [{ id: a, numero: '318' }, { id: c, numero: '321' }], centavos: 1290, taxa: 1600, prometido: as('20:50').toISOString() });
      expect((await r.trilha('chamou_entregador_de_fora')).map((x: any) => [x.pedido, x.junto]).sort()).toEqual([['318', '321'], ['321', '318']]);

      // O segundo toque é a mesma corrida. A mesma chave para um só, não.
      expect((await b.s.chamar.chamar(r.presidente, null, corpo, AGORA)).jaFoi).toBe(true);
      expect((await b.s.chamar.chamar(r.presidente, null, { ...corpo, pedidoId: c, junto: a }, AGORA)).jaFoi).toBe(true);
      expect(await recusado(b.s.chamar.chamar(r.presidente, null, { ...corpo, junto: undefined }, AGORA))).toMatchObject({ code: 'OUTRO_CHAMADO' });
      expect(b.ela.das('chamar')).toHaveLength(1);
    });

    it('a corrida anda com os dois: saem juntos, e a página dela, que mostra os dois endereços, não vai a nenhum cliente', async () => {
      const { r, a, c, corrida, externo } = await chamarOsDois();
      b.ela.nomes.set('moto-1', 'Wagner Inventado');
      b.ela.mudar(externo, 'PICKED_UP', 'moto-1');
      await volta(r, depois(8));
      expect([(await r.noBanco(a)).status, (await r.noBanco(c)).status]).toEqual(['despachado', 'despachado']);
      const dele = async (id: string) => {
        const x = await corridaDoPedido(b.db, r.t, id, depois(8));
        return [x?.nome, horaDe(x?.chegaEm), x?.rastreioUrl];
      };
      expect([await dele(a), await dele(c)]).toEqual([['Wagner', '20:38', null], ['Wagner', '20:42', null]]);
      b.ela.mudar(externo, 'COMPLETED', 'moto-1');
      await volta(r, depois(25));
      expect([(await r.noBanco(a)).status, (await r.noBanco(c)).status, (await comoEsta(r, corrida, depois(25))).situacao]).toEqual(['entregue', 'entregue', 'entregue']);
    });

    it('o preço dos dois não chama um, e o de um não chama os dois', async () => {
      const { r, a, c } = await osDois();
      const { juntos: [j], pedidos } = (await pedirPrecos(r)).lista;
      const tentar = (corpo: Record<string, unknown>) => recusado(b.s.chamar.chamar(r.presidente, null, { chave: randomUUID(), pin: PIN, ...corpo }, AGORA));
      expect(await tentar({ pedidoId: a, precoId: j.precoId, centavos: 1290 })).toMatchObject({ status: 409, code: 'PRECO_VENCEU' });
      expect(await tentar({ pedidoId: a, junto: c, precoId: pedidos[0].ofertas[0].precoId, centavos: 980 })).toMatchObject({ code: 'PRECO_VENCEU' });
      expect(await tentar({ pedidoId: a, junto: a, precoId: j.precoId, centavos: 1290 })).toMatchObject({ code: 'PRECO_VENCEU' });
      expect(await tentar({ pedidoId: a, junto: 'o outro', precoId: j.precoId, centavos: 1290 })).toMatchObject({ status: 400 });
      await b.s.ajustes.salvar(r.presidente, { juntar: false });
      expect(await tentar(corpoDosDois(j))).toMatchObject({ code: 'JUNTAR_DESLIGADO' });
      expect([b.ela.das('chamar').length, (await r.corridas()).length]).toEqual([0, 0]);
    });

    it('um dos dois mudou entre a tela e o PIN: a recusa diz qual, e nada sai', async () => {
      const casos: [Record<string, unknown>, Record<string, unknown>][] = [
        [{ status: 'cancelado' }, { code: 'PEDIDO_SAIU', message: 'Um dos dois pedidos não está mais esperando entregador.' }],
        [{ status_pagamento: 'na_entrega', pago: false, forma_pagamento: 'dinheiro' }, { code: 'A_RECEBER', message: 'Pedido 321: O cliente paga na porta. Este pedido só vai com os da casa.' }],
      ];
      for (const [muda, motivo] of casos) {
        const { r, c } = await osDois();
        const [j] = (await pedirPrecos(r)).lista.juntos;
        for (const [coluna, valor] of Object.entries(muda)) await r.q(`update pedido_externo set ${coluna} = $2 where id = $1`, [c, valor]);
        expect(await recusado(b.s.chamar.chamar(r.presidente, null, corpoDosDois(j), AGORA))).toMatchObject({ status: 409, ...motivo });
        expect([(await r.corridas()).length, b.ela.das('chamar').length]).toEqual([0, 0]);
      }
    });

    it('a cotação dos dois também vence em 5 minutos: o Regem pede outra, dos dois; e o teto do dia conta o preço inteiro', async () => {
      const { r } = await osDois();
      const [j] = (await pedirPrecos(r)).lista.juntos;
      b.ele.agora = b.ela.agora = depois(6);
      await b.s.ajustes.salvar(r.presidente, { tetoDia: 4000 });
      expect((await b.s.chamar.chamar(r.presidente, null, corpoDosDois(j), depois(6))).corrida.centavos).toBe(1290);
      expect(b.ela.das('preco').map((x) => x.corpo.data.stops.length)).toEqual([2, 2, 3, 3]);
      const horas = await r.q('select prev_chega_em from entrega_fora_corrida_pedido where tenant_id = $1 order by 1', [r.t]);
      expect(horas.map((x: any) => horaDe(x.prev_chega_em))).toEqual(['20:44', '20:48']);

      // Mais dois pares no mesmo bairro: 1290, 1450 e 1270 passam de 4000 por 10 centavos.
      const outroPar = async (perto: number, centavos: number) => {
        for (const km of [perto, perto + 0.5]) await r.pedido({ km, prometido: '21:20', lalamove: 1400 });
        b.ela.precos.set(LalamoveDeMentira.caminho(aKm('c', perto), aKm('c', perto + 0.5)), centavos);
        const [k] = (await pedirPrecos(r, depois(6))).lista.juntos;
        expect(k.centavos).toBe(centavos);
        return k;
      };
      await b.s.chamar.chamar(r.presidente, null, corpoDosDois(await outroPar(1.5, 1450)), depois(6));
      const m = await outroPar(3, 1270);
      expect(await recusado(b.s.chamar.chamar(r.presidente, null, corpoDosDois(m), depois(6)))).toMatchObject({ code: 'TETO_DO_DIA' });
    });

    it('o gerente pede os dois, e o "Agora não" do presidente fecha nos dois', async () => {
      const { r, a, c } = await osDois({ loja: 'n' });
      b.ela.agora = AGORA;
      const { lista } = await b.s.precos.pedir(r.gerente, r.lojas.n, {}, AGORA);
      const [j] = lista.juntos;
      const pedido = { pedidoId: a, junto: c, precoId: j.precoId };
      expect(await b.s.chamar.pedir(r.gerente, r.lojas.n, pedido, AGORA)).toEqual({ ok: true, jaFoi: false });
      expect(await b.s.chamar.pedir(r.gerente, r.lojas.n, pedido, AGORA)).toEqual({ ok: true, jaFoi: true });
      expect((await ver(r)).pedidos.map((p) => [p.numero, p.recado?.tipo, p.recado?.precoId === j.precoId, p.recado?.centavos])).toEqual([['318', 'pedir', true, 1290], ['321', 'pedir', true, 1290]]);
      expect(await recusado(b.s.chamar.chamar(r.gerente, r.lojas.n, corpoDosDois(j), AGORA))).toMatchObject({ status: 403 });
      expect(await b.s.chamar.fecharRecado(r.presidente, null, { pedidoId: c })).toEqual({ ok: true, jaFoi: false });
      expect((await ver(r)).pedidos.map((p) => p.recado)).toEqual([null, null]);
      expect(await b.s.chamar.fecharRecado(r.presidente, null, { pedidoId: a })).toEqual({ ok: true, jaFoi: true });
      // O chamado dos dois também fecha o que foi pedido.
      await b.s.chamar.pedir(r.gerente, r.lojas.n, pedido, AGORA);
      await b.s.chamar.chamar(r.presidente, null, corpoDosDois(j), AGORA);
      expect((await r.q('select fim from entrega_fora_recado where tenant_id = $1 order by criado_em, id', [r.t])).map((x: any) => x.fim)).toEqual(['nao', 'nao', 'chamou', 'chamou']);
    });

    it('um cancelado antes da coleta vira "confira": o Regem nunca cancela a corrida sozinho, e o outro segue', async () => {
      const { r, a, c, corrida, externo } = await chamarOsDois();
      b.ela.mudar(externo, 'ON_GOING', 'moto-1');
      await volta(r, depois(2));
      await r.q(`update pedido_externo set status = 'cancelado' where id = $1`, [c]);
      await volta(r, depois(3));
      expect(await comoEsta(r, corrida, depois(3))).toMatchObject({
        situacao: 'vindo', podeCancelar: true, recados: ['Um dos dois pedidos foi cancelado: o 321. Confira. Cancelar a corrida deixa o outro sem entregador.'],
      });
      expect(b.ela.das('cancelar')).toEqual([]);
      b.ela.mudar(externo, 'PICKED_UP', 'moto-1');
      await volta(r, depois(8));
      expect([(await r.noBanco(a)).status, (await r.noBanco(c)).status]).toEqual(['despachado', 'cancelado']);
      expect((await comoEsta(r, corrida, depois(8))).recados).toEqual(['Um dos dois pedidos desta corrida foi cancelado.']);
      b.ela.mudar(externo, 'COMPLETED', 'moto-1');
      await volta(r, depois(20));
      expect([(await r.noBanco(a)).status, (await r.noBanco(c)).status, b.ela.das('cancelar').length]).toEqual(['entregue', 'cancelado', 0]);
    });

    it('o que alguém da casa levou é dele: a corrida fala só do outro, e cancelada devolve os dois', async () => {
      const { r, a, c, corrida, externo } = await chamarOsDois();
      const quem = await r.entregador('Rita', 'c');
      await r.q(`update pedido_externo set status = 'despachado', entregador_id = $2, entregador_nome = 'Rita', despachado_em = $3 where id = $1`, [c, quem, depois(3).toISOString()]);
      expect((await comoEsta(r, corrida, depois(3))).recados).toEqual(['Alguém da casa já levou um dos dois pedidos: o 321. Confira. Cancelar a corrida deixa o outro sem entregador.']);
      b.ela.mudar(externo, 'COMPLETED', 'moto-1');
      await volta(r, depois(20));
      expect([(await r.noBanco(a)).status, (await r.noBanco(c)).status]).toEqual(['entregue', 'despachado']);

      const outra = await chamarOsDois();
      expect((await b.s.corridas.cancelar(outra.r.presidente, null, outra.corrida, { porque: 'Um da casa voltou' }, depois(1))).corrida.situacao).toBe('cancelada');
      expect((await ver(outra.r, depois(2))).pedidos.map((p) => [p.numero, p.corrida, p.ultimaCorrida?.id === outra.corrida])).toEqual([['318', null, true], ['321', null, true]]);
    });
  });

  describe('a credencial e o serviço da loja', () => {
    const DA_DMS = { sub: randomUUID(), nome: 'Suporte do Teste', perfil: 'tecnico' } as any;
    const guardar = (r: Rede, situacaoVista = 'sem_chave', mais: Record<string, unknown> = {}) => b.s.console.guardar(DA_DMS, r.lojas.c, { ...CHAVE_DELA, ambiente: 'teste', situacaoVista, ...mais });
    const noServico = async (r: Rede) => (await r.q(`select * from entrega_fora_servico where tenant_id = $1 and servico = 'lalamove'`, [r.t]))[0];
    const naTela = async (r: Rede) => (await b.s.ajustes.ler(r.presidente, null)).lojas.find((l) => l.id === r.lojas.c)!;

    it('sem a credencial, a tela é a de antes: só o iFood, e nada se pergunta à Lalamove', async () => {
      const r = await b.rede();
      await r.ligarIfood('c');
      const id = await r.pedido({ ifood: [1100, 15] });
      const p = await precos(r, id);
      expect([p.ofertas.map((o) => o.servico), p.recusas]).toEqual([['iFood'], []]);
      expect((await naTela(r)).servicos.map((s) => s.id)).toEqual(['ifood']);
      expect(await recusado(b.s.ajustes.conferirServico(r.presidente, null, { unidadeId: r.lojas.c }, 'lalamove'))).toMatchObject({ status: 409, code: 'SEM_CHAVE' });
      expect(b.ela.chamadas).toEqual([]);
    });

    it('o console guarda depois de perguntar à Lalamove, cifra, e nunca mostra; quem liga é o presidente', async () => {
      const r = await b.rede();
      await r.q('update cardapio_config set contato_loja = $2 where unidade_id = $1', [r.lojas.c, '(11) 3000-0000']);
      expect(await recusado(guardar(r, 'sem_chave', { segredo: 'sk_test_outro-segredo-errado' }))).toMatchObject({ status: 400, code: 'CHAVE_RECUSADA' });
      b.ela.responde.cidades = semResposta;
      expect(await recusado(guardar(r))).toMatchObject({ status: 409, code: 'SEM_RESPOSTA' });
      b.ela.responde = {};
      expect(await noServico(r)).toBeUndefined();
      const { loja } = await guardar(r);
      expect(loja).toMatchObject({ id: r.lojas.c, situacao: 'com_chave', final: '0000', ambiente: 'teste', por: 'Suporte do Teste', falta: [] });
      expect(await recusado(guardar(r))).toMatchObject({ status: 409, code: 'SITUACAO_MUDOU' });

      // Em nenhum lugar a chave inteira: nem na resposta, nem no banco aberto, nem na trilha.
      const gravado = await noServico(r);
      const trilha = await r.q(`select * from distribuicao_auditoria where alvo = $1 or detalhe::text like $2`, [r.lojas.c, `%${r.lojas.c}%`]);
      for (const x of [loja, gravado, trilha, await naTela(r), await b.s.console.lojas({ busca: '' })]) expect(JSON.stringify(x)).not.toMatch(/chave-de-mentira|segredo-de-mentira/);
      expect(gravado).toMatchObject({ ligado: false, credencial: expect.stringMatching(/.{40,}/) });

      // Guardada não é ligada: nenhum preço sai até o presidente ligar.
      const id = await r.pedido({ lalamove: 980 });
      expect((await b.s.precos.pedir(r.presidente, null, {}, AGORA)).perguntou).toBe(0);
      expect(await recusado(b.s.ajustes.conferirServico(r.gerente, r.lojas.n, { unidadeId: r.lojas.c }, 'lalamove'))).toMatchObject({ status: 403 });
      expect((await b.s.ajustes.conferirServico(r.presidente, null, { unidadeId: r.lojas.c }, 'lalamove')).servico).toMatchObject({ id: 'lalamove', nome: 'Lalamove', ligado: true, motivo: null });
      expect(b.ela.das('chamar')).toEqual([]);
      expect(daLala(await precos(r, id))).toMatchObject({ centavos: 980 });
      // Desligada pelo presidente: a credencial continua guardada.
      expect((await b.s.ajustes.desligarServico(r.presidente, null, { unidadeId: r.lojas.c }, 'lalamove')).servico.ligado).toBe(false);
      expect((await noServico(r)).credencial).toBe(gravado.credencial);
    });

    it('ligar diz por que não: a cidade fora da lista dela, sem moto ali, sem o telefone da loja e a chave que deixou de valer', async () => {
      const ligar = async (arruma: (r: Rede) => unknown) => {
        const r = await b.rede();
        await r.ligarLalamove('c', { ligado: false });
        // As cidades ficam guardadas por um dia: cada caso pergunta de novo.
        (b.s.lalamove as any).cidades.clear();
        b.ela.responde = {};
        await arruma(r);
        const { ligado, resposta, motivo } = (await b.s.ajustes.conferirServico(r.presidente, null, { unidadeId: r.lojas.c }, 'lalamove')).servico;
        return [ligado, resposta, motivo];
      };
      b.ela.chamadas = [];
      expect(await ligar(() => undefined)).toEqual([true, 'pronto', null]);
      // Quem prova é a resposta dela: o preço até um ponto ao lado, sem nada de cliente nenhum.
      expect(b.ela.das('preco').map((x) => x.corpo.data.stops.map((s: any) => s.coordinates.lat !== '' && s.address !== ''))).toEqual([[true, true]]);
      expect(await ligar(() => (b.ela.cidades = ['Outra Cidade']))).toEqual([false, 'sem_servico', 'A Lalamove não atende Cidade do Teste.']);
      b.ela.cidades = ['Cidade do Teste'];
      expect(await ligar(() => (b.ela.responde.cidades = () => ({ status: 200, corpo: { data: [{ name: 'Cidade do Teste', services: [{ key: 'CARRO', description: 'Carro' }] }] } })))).toEqual([false, 'sem_servico', 'A Lalamove não tem moto em Cidade do Teste.']);
      expect(await ligar((r) => r.q('update cardapio_config set contato_loja = null, whatsapp = null where unidade_id = $1', [r.lojas.c]))).toEqual([false, 'sem_servico', expect.stringContaining('Falta o telefone da loja')]);
      expect(await ligar(() => (b.ela.responde.cidades = () => ({ status: 401, corpo: { message: 'Unauthorized' } })))).toEqual([false, 'sem_servico', 'A Lalamove não aceitou a chave desta loja. Fale com o suporte do Regem.']);
      expect(await ligar(() => (b.ela.responde.preco = erroDela(422, 'ERR_OUT_OF_SERVICE_AREA')))).toEqual([false, 'sem_servico', 'A Lalamove não atende o endereço desta loja.']);
      expect(await ligar(() => (b.ela.responde.preco = semResposta))).toEqual([false, 'nao_respondeu', 'A Lalamove não respondeu. Tente de novo daqui a pouco.']);
      (b.s.lalamove as any).cidades.clear();
    });

    it('tirar a credencial espera a corrida acabar; depois, a Lalamove some da loja', async () => {
      const { r, corrida, externo } = await uma();
      const tirar = (situacaoVista: string) => b.s.console.tirar(DA_DMS, r.lojas.c, { situacaoVista });
      expect(await recusado(tirar('com_chave'))).toMatchObject({ code: 'SITUACAO_MUDOU' });
      expect(await recusado(tirar('ligada'))).toMatchObject({ status: 409, code: 'CORRIDA_NA_RUA' });
      b.ela.mudar(externo, 'COMPLETED', 'moto-1');
      await volta(r, depois(10));
      expect((await tirar('ligada')).loja).toMatchObject({ situacao: 'sem_chave', final: null, ambiente: null });
      expect(await recusado(tirar('sem_chave'))).toMatchObject({ code: 'SITUACAO_MUDOU' });
      expect((await naTela(r)).servicos.map((s) => s.id)).toEqual(['ifood']);
      // A corrida que já acabou continua na lista.
      expect((await comoEsta(r, corrida, depois(11))).servico).toBe('Lalamove');
    });

    it('o console acha a loja pelo nome, e não traz mais do que mostra', async () => {
      const { r } = await uma();
      const { lojas, noMaximo } = await b.s.console.lojas({ busca: 'Loja Centro' });
      expect([lojas.length <= noMaximo, lojas.some((l) => l.id === r.lojas.c && l.situacao === 'ligada')]).toEqual([true, true]);
      expect((await b.s.console.lojas({ busca: '%' })).lojas).toEqual([]);
      expect(await recusado(b.s.console.lojas({ outra: 'x' }))).toMatchObject({ status: 400 });
      expect(await recusado(b.s.console.guardar(DA_DMS, randomUUID(), { ...CHAVE_DELA, ambiente: 'teste', situacaoVista: 'sem_chave' }))).toMatchObject({ status: 404 });
    });
  });

  it('o servidor de mentira confere a assinatura: a chave errada não passa', async () => {
    const r = await new LalamoveDeMentira().fetch('https://rest.sandbox.lalamove.com/v3/cities', { headers: { Authorization: `hmac ${CHAVE_DELA.chave}:1545880607433:${'0'.repeat(64)}`, Market: 'BR', 'Request-ID': 'x' } });
    expect(r.status).toBe(401);
  });
}
