// O QUE O SERVIDOR RESPONDE ÀS TELAS DO ENTREGADOR DE FORA, para o roteiro (`frontend/roteiros/entregador-de-fora.mjs`) e para o
// `check:entregador-de-fora`: a noite do desenho (`mockups/regem-entregador-de-fora.html`), as corridas com uma de cada situação, as 4 semanas do
// "Quanto custa" e os ajustes. Cada chamada fica em `entregador-de-fora-respostas.json`; em toda rodada esta spec confere que os campos guardados
// continuam os de agora (V47, ERR-1919). Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL. A recusa passa pelo filtro de verdade, e o
// iFood é o de mentira: nada sai daqui.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { pelaPorta } from '../lucro-do-prato/lucro.semente.teste-spec';
import {
  AGORA, aHistoria, aNoiteDoDesenho, as, avisoDele, bancada, depois, PIN, PIN_ERRADO, recusaDele, recusaPelaPorta as recusa, semanasAtras, semResposta, type Bancada, type Rede,
} from './entregador-de-fora.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
if (!URL_PG) console.warn('entregador-de-fora-respostas-pg.spec: sem TEST_PG_URL — PULADO');

(URL_PG ? describe : describe.skip)('as respostas que as telas do entregador de fora usam (Postgres)', () => {
  jest.setTimeout(240_000);
  let b: Bancada;
  const doRoteiro = URL_PG ? respostasDoRoteiro('entregador-de-fora-respostas.json') : () => undefined;
  /** O relógio do banco é o de verdade: no arquivo, a hora do recado e a da conferência são a da noite do desenho, e ele só muda quando a resposta muda. */
  const guardar = (nome: string, resposta: unknown) =>
    doRoteiro(nome, JSON.parse(JSON.stringify(resposta ?? null).replace(/("conferidoEm":|"recado":\{"tipo":"\w+","quem":"[^"]*","em":)"[^"]+"/g, `$1"${AGORA.toISOString()}"`)));
  beforeAll(async () => {
    b = await bancada('respostas');
  }, 400_000);
  afterAll(() => b?.fechar(), 60_000);
  beforeEach(() => b.ele.limpar());

  const de = (lista: any, numero: number) => lista.pedidos.find((p: any) => p.numero === String(numero));
  const ver = (r: Rede, agora = AGORA) => b.s.lista.ver(r.presidente, null, agora);
  /** O preço de agora de um pedido e o corpo que a tela manda para chamar por ele. */
  const paraChamar = async (r: Rede, pedidoId: string, agora = AGORA) => {
    b.ele.agora = agora;
    const { lista } = await b.s.precos.pedir(r.presidente, null, { pedidoId }, agora);
    const { precoId, centavos } = lista.pedidos.find((p: any) => p.id === pedidoId)!.ofertas[0];
    return { chave: randomUUID(), pedidoId, precoId, centavos, pin: PIN };
  };
  const chamar = async (r: Rede, pedidoId: string, agora = AGORA) => b.s.chamar.chamar(r.presidente, null, await paraChamar(r, pedidoId, agora), agora);
  const avisar = async (r: Rede, corrida: string, nome: string, em: Date, meta: Record<string, unknown> = {}) => {
    const { externo_id: externo } = (await r.corridas()).find((c) => c.id === corrida);
    const ligacao = (await b.s.porta.ligacao(r.t, r.lojas.c))!;
    expect(await b.s.passos.aviso(ligacao, avisoDele(externo, nome, em, meta), em)).toBe('feito');
  };

  it('a noite do desenho: a lista, os preços, o pedido do gerente, a espera e o chamado com o PIN', async () => {
    const { r, p } = await aNoiteDoDesenho(b);
    await r.ligarIfood('n');
    const vera = await r.pessoa('Vera', 'gerente', { unidade: r.lojas.c });

    // ── a chave ──
    guardar('ligado', b.s.lista.disponivel(r.presidente));
    guardar('ligado · gerente', b.s.lista.disponivel(r.gerente));
    delete process.env.ENTREGADOR_DE_FORA;
    guardar('desligado', b.s.lista.disponivel(r.presidente));
    process.env.ENTREGADOR_DE_FORA = '1';
    guardar('frase', await b.s.pin.pagina(r.presidente));

    // ── o que se lê, antes e depois dos preços ──
    guardar('lista · sem os preços', await ver(r));
    // O iFood da empresa fica numa loja só: o preço de cada loja é pedido com a ligação nela.
    await r.ligarIfood('n', false);
    await b.s.precos.pedir(r.presidente, null, {}, AGORA);
    await r.ifoodNa('n');
    const precos = await b.s.precos.pedir(r.presidente, null, {}, AGORA);
    guardar('precos · todos', precos);
    const lista = await ver(r);
    guardar('lista · presidente', lista);
    expect(lista.pedidos.map((x) => [x.numero, x.situacao])).toEqual([['318', 'fora'], ['209', 'fora'], ['321', 'fora'], ['322', 'teto'], ['207', 'casa'], ['316', 'casa']]);
    guardar('lista · gerente', await b.s.lista.ver(r.gerente, r.lojas.n, AGORA));
    guardar('lista · sem valores', await b.s.lista.ver(vera, r.lojas.c, AGORA));

    // ── o gerente pede, e o presidente vê ──
    const q = de(lista, 209).ofertas[0];
    guardar('pedir · feito', await b.s.chamar.pedir(r.gerente, r.lojas.n, { pedidoId: p['209'], precoId: q.precoId }, AGORA));
    guardar('lista · o gerente já pediu', await b.s.lista.ver(r.gerente, r.lojas.n, AGORA));
    guardar('lista · com o pedido do gerente', await ver(r));
    guardar('recado · fechado', await b.s.chamar.fecharRecado(r.presidente, null, { pedidoId: p['209'] }));

    // ── esperar alguém da casa ──
    guardar('esperar · avisou', await b.s.chamar.esperar(r.presidente, null, { pedidoId: p['322'], colaboradorId: r.casa.Rita, avisarCliente: true }, AGORA));
    guardar('lista · esperando a Rita', await ver(r));
    await b.s.chamar.fecharRecado(r.presidente, null, { pedidoId: p['322'] });
    guardar('esperar · sem aviso', await b.s.chamar.esperar(r.presidente, null, { pedidoId: p['322'], colaboradorId: r.casa.Rita, avisarCliente: false }, AGORA));
    await b.s.chamar.fecharRecado(r.presidente, null, { pedidoId: p['322'] });

    // ── chamar ──
    await r.ifoodNa('c');
    const { precoId, centavos } = de(lista, 318).ofertas[0];
    const corpo = { chave: randomUUID(), pedidoId: p['318'], precoId, centavos };
    guardar('recusa · PIN errado', await recusa(b.s.chamar.chamar(r.presidente, null, { ...corpo, pin: PIN_ERRADO }, AGORA)));
    guardar('chamar · feito', await b.s.chamar.chamar(r.presidente, null, { ...corpo, pin: PIN }, AGORA));
    guardar('lista · chamado', await ver(r));
    guardar('recusa · já chamaram', await recusa(b.s.chamar.chamar(r.presidente, null, { ...corpo, chave: randomUUID(), pin: PIN }, AGORA)));
    await r.q(`update pedido_externo set status = 'despachado' where id = $1`, [p['321']]);
    guardar('recusa · já saiu', await recusa(b.s.chamar.chamar(r.presidente, null, { ...corpo, chave: randomUUID(), pedidoId: p['321'], precoId: de(lista, 321).ofertas[0].precoId, centavos: 1150, pin: PIN }, AGORA)));
    expect(b.ele.das('chamar')).toHaveLength(1);
  });

  it('uma loja só: o preço que mudou, o iFood que não aceitou, a resposta que se perdeu e o teto do dia', async () => {
    const r = await b.rede();
    await r.ligarIfood('c');
    const vera = await r.pessoa('Vera', 'gerente', { unidade: r.lojas.c, valores: true });
    const daLoja = () => b.s.lista.ver(vera, r.lojas.c, AGORA);
    const id = await r.pedido({ numero: 501, prometido: '21:10', taxa: 8, ifood: [1100, 15] });
    const corpo = await paraChamar(r, id);
    guardar('lista · um só', await ver(r));

    // Dezesseis minutos depois o preço venceu, e o novo é mais caro: a recusa traz o de agora.
    await r.pedido({ mais: { status: 'cancelado' }, ifood: [1180, 15] });
    const mudou = await recusa(b.s.chamar.chamar(r.presidente, null, corpo, depois(16)));
    guardar('recusa · o preço mudou', mudou);
    const novo = { ...corpo, chave: randomUUID(), precoId: mudou.corpo.details.precoId, centavos: mudou.corpo.details.centavos };
    b.ele.responde.chamar = recusaDele('HighDemand');
    guardar('chamar · o iFood não aceitou', await b.s.chamar.chamar(r.presidente, null, novo, depois(16)));
    guardar('lista · o iFood não aceitou', await ver(r, depois(16)));
    b.ele.responde.chamar = semResposta;
    guardar('chamar · sem resposta', await b.s.chamar.chamar(r.presidente, null, { ...novo, chave: randomUUID() }, depois(17)));
    guardar('lista · sem resposta', await ver(r, depois(18)));
    b.ele.responde = {};

    // O limite do dia: a dúvida conta, e o que passa não sai.
    await r.q(`insert into entrega_fora_ajuste (tenant_id, teto_dia) values ($1, 4000) on conflict (tenant_id) do update set teto_dia = 4000`, [r.t]);
    await r.corridaFeita('c', '2027-09-17', { numero: 490, centavos: 1900, horas: { pediu_em: '19:00', entregou_em: '19:30' } });
    const outro = await r.pedido({ numero: 502, prometido: '21:30', ifood: [1100, 15] });
    guardar('recusa · o teto do dia', await recusa(chamar(r, outro, depois(18))));
    expect((await daLoja()).pedidos.length).toBeGreaterThan(0);
  });

  it('o que o Regem não sabe, o que falta e o que ninguém leva: a loja com um da casa sem hora de volta, e a outra sem ninguém', async () => {
    const r = await b.rede();
    await r.ligarIfood('c');
    await r.ifoodNa('n');
    await r.entregador('Ana', 'c', { volta: null });
    await r.pedido({ loja: 'c', numero: 601 });
    await r.pedido({ loja: 'c', numero: 602, km: null, mais: { endereco_bairro: 'Porto' } });
    const aReceber = await r.pedido({ loja: 'n', numero: 611, receber: 'dinheiro', total: 62.4 });
    const semCep = await r.pedido({ loja: 'n', numero: 612, km: 2.2, mais: { endereco_cep: null } });
    await r.pedido({ loja: 'n', numero: 613, km: 2.3, prometido: '20:25', ifood: [1000, 16] });
    await r.pedido({ loja: 'n', numero: 614, km: 9, prometido: '21:20', ifood: [1990, 30] });
    await b.s.precos.pedir(r.presidente, null, {}, AGORA);
    const foraDaArea = await r.pedido({ loja: 'n', numero: 615, km: 14, prometido: '21:20' });
    b.ele.responde.preco = recusaDele('DeliveryDistanceTooHigh');
    await b.s.precos.pedir(r.presidente, null, { pedidoId: foraDaArea }, AGORA);
    b.ele.responde = {};
    const lista = await ver(r);
    guardar('lista · o que falta', lista);
    expect(lista.pedidos.map((x) => [x.numero, x.situacao, x.falta])).toEqual(expect.arrayContaining([
      ['601', 'nao_sei', 'volta'], ['602', 'nao_sei', 'distancia'], ['611', 'casa', null], ['612', 'sem_preco', null], ['613', 'tarde', null], ['614', 'teto', null], ['615', 'sem_preco', null],
    ]));

    guardar('pix · saiu', await b.s.chamar.oferecerPix(r.presidente, null, { pedidoId: aReceber }, AGORA));
    // O registro do aviso é gravado logo depois do envio.
    for (let i = 0; i < 40 && !(await r.q(`select 1 from pedido_envio where pedido_id = $1 and acao = 'oferta_pix'`, [aReceber])).length; i++) await new Promise((ok) => setTimeout(ok, 50));
    guardar('pix · já foi', await b.s.chamar.oferecerPix(r.presidente, null, { pedidoId: aReceber }, AGORA));
    guardar('cep · guardado', await b.s.chamar.completarCep(r.presidente, null, { pedidoId: semCep, cep: '01000-000' }));
    guardar('lista · com o CEP', await ver(r));
    // A pessoa, que está na loja e sabe, pede o preço do que o Regem não sabe.
    await r.ifoodNa('c');
    guardar('precos · de um só', await b.s.precos.pedir(r.presidente, null, { pedidoId: de(lista, 601).id }, AGORA));

    // Com o "pronto há 8 minutos", o que acabou de ficar pronto ainda espera alguém da casa.
    const e = await b.rede();
    await e.ligarIfood('c');
    await b.s.ajustes.salvar(e.presidente, { esperaMin: 8 });
    await e.pedido({ numero: 621, pronto: '20:10', prometido: '21:10' });
    guardar('lista · ainda espera', await ver(e));
  });

  it('a noite sem pedido, a loja sem serviço e a falha de dentro', async () => {
    const vazia = await b.rede();
    await vazia.ligarIfood('c');
    guardar('lista · vazia', await ver(vazia));
    const sem = await b.rede();
    await sem.pedido({ numero: 701 });
    guardar('lista · nenhum serviço', await ver(sem));
    const aoLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    guardar('falha · de dentro', pelaPorta(new Error('caiu no meio')));
    aoLog.mockRestore();
  });

  it('as corridas: uma de cada situação, cancelar, conferir no Portal, e as 4 semanas do "Quanto custa"', async () => {
    const r = await b.rede();
    await r.ligarIfood('c');
    for (const nome of ['Carlos', 'Rita', 'Bruno']) await r.entregador(nome, 'c', { faltou: true });
    for (const nome of ['Léo', 'Sara']) await r.entregador(nome, 'n', { faltou: true });
    await aHistoria(r);
    await b.s.ajustes.salvar(r.presidente, { tetoDia: 10000 });
    const vera = await r.pessoa('Vera', 'gerente', { unidade: r.lojas.c });

    // ── as de hoje, pelo caminho de verdade ──
    const umaDeHoje = async (numero: number, hora: string, prometido: string, bairro: string) => {
      const id = await r.pedido({ numero, pronto: '18:40', prometido, taxa: 7, ifood: [1100, 15], mais: { endereco_bairro: bairro } });
      return { id, corrida: (await chamar(r, id, as(hora))).corrida.id };
    };
    const moto = { workerName: 'Jorge Lima', workerVehicleType: 'MOTORCYCLE' };
    const voltou = await umaDeHoje(301, '19:00', '19:40', 'Vila Nova');
    await avisar(r, voltou.corrida, 'ASSIGN_DRIVER', as('19:03'), { ...moto, workerName: 'Denis Reis' });
    await avisar(r, voltou.corrida, 'DISPATCHED', as('19:12'));
    await avisar(r, voltou.corrida, 'DELIVERY_RETURNED_TO_ORIGIN', as('19:50'));
    const rua = await umaDeHoje(310, '19:50', '20:30', 'Jardim Velho');
    await avisar(r, rua.corrida, 'ASSIGN_DRIVER', as('19:52'), moto);
    await avisar(r, rua.corrida, 'ARRIVED_AT_ORIGIN', as('19:58'));
    await avisar(r, rua.corrida, 'DISPATCHED', as('20:01'));
    await avisar(r, rua.corrida, 'DELIVERY_RETURN_CODE_REQUESTED', as('20:10'), { HANDSHAKE_CODE: '4812' });
    const vindo = await umaDeHoje(312, '20:06', '20:45', 'Centro');
    await avisar(r, vindo.corrida, 'ASSIGN_DRIVER', as('20:08'), { ...moto, workerName: 'Paulo Dias' });
    const procurando = await umaDeHoje(314, '20:12', '20:50', 'Porto');
    b.ele.responde.chamar = semResposta;
    const perdida = await umaDeHoje(315, '20:11', '20:55', 'Porto');
    b.ele.responde = {};

    // ── as de outros dias ──
    const ontem = semanasAtras(0, 1);
    await r.corridaFeita('c', ontem, { numero: 280, horas: { pediu_em: '20:30', ninguem_em: '20:36' }, mais: { por_falta: true } });
    await r.corridaFeita('c', ontem, { numero: 281, horas: { pediu_em: '20:40', aceitou_em: '20:42', cancelou_em: '20:45' }, mais: { centavos: 1100, cobranca: 'a_conferir', motivo: 'O cliente cancelou', cancelou_por_nome: 'Helena', entregador_nome: 'Jorge' } });
    await r.corridaFeita('c', ontem, { numero: 282, horas: { pediu_em: '21:00', recusou_em: '21:00' }, mais: { motivo: 'O iFood está com muitos pedidos agora. Tente daqui a pouco.', externo_id: null, registrada_em: null } });
    await r.corridaFeita('c', ontem, {
      numero: 283, centavos: 1240, prometido: '20:45', horas: { pediu_em: '20:10', aceitou_em: '20:13', na_loja_em: '20:25', pegou_em: '20:30', entregou_em: '20:56' }, mais: { entregador_nome: 'Jorge', entregador_veiculo: 'MOTORCYCLE', pedida_por_nome: 'Marcos' },
    });

    const lista = await b.s.corridas.lista(r.presidente, null, {}, AGORA);
    guardar('corridas · presidente', lista);
    expect(new Set(lista.corridas.map((c) => c.situacao))).toEqual(new Set(['a_conferir', 'procurando', 'vindo', 'rua', 'voltou', 'ninguem', 'entregue', 'cancelada', 'recusada']));
    guardar('corridas · sem valores', await b.s.corridas.lista(vera, r.lojas.c, { dias: '7' }, AGORA));
    guardar('corridas · gerente', await b.s.corridas.lista(r.gerente, r.lojas.n, { dias: '7' }, AGORA));
    guardar('lista · com o que voltou', await ver(r));

    // ── cancelar e conferir ──
    guardar('motivos · já aceitou', await b.s.corridas.motivos(r.presidente, null, vindo.corrida));
    guardar('motivos · ninguém aceitou', await b.s.corridas.motivos(r.presidente, null, procurando.corrida));
    guardar('recusa · já está com o pedido', await recusa(b.s.corridas.motivos(r.presidente, null, rua.corrida)));
    guardar('cancelar · pedido', await b.s.corridas.cancelar(r.presidente, null, vindo.corrida, { motivoId: 501, porque: 'Um da casa voltou' }, AGORA));
    guardar('conferir · está lá', await b.s.corridas.conferir(r.presidente, null, perdida.corrida, { foi: 'sim' }, AGORA));
    guardar('recusa · nada a conferir', await recusa(b.s.corridas.conferir(r.presidente, null, perdida.corrida, { foi: 'nao' }, AGORA)));
    const semFim = await b.s.corridas.lista(r.presidente, null, { dias: '7' }, depois(200));
    guardar('corridas · sem fim', { ...semFim, corridas: semFim.corridas.filter((c) => c.conferir === 'acabou') });
    guardar('conferir · entregue', await b.s.corridas.conferir(r.presidente, null, procurando.corrida, { foi: 'entregue' }, depois(200)));

    // ── quanto custa ──
    guardar('quanto · 4 semanas', await b.s.quanto.ver(r.presidente, null, { semanas: '4' }, AGORA));
    guardar('quanto · 8 semanas', await b.s.quanto.ver(r.presidente, null, { semanas: '8' }, AGORA));
    guardar('quanto · gerente', await b.s.quanto.ver(r.gerente, r.lojas.n, {}, AGORA));
    guardar('quanto · sem valores', await b.s.quanto.ver(vera, r.lojas.c, {}, AGORA));

    // ── a página do pedido que o cliente abre ──
    const token = randomUUID().replace(/-/g, '');
    await r.q('update pedido_externo set rastreio_token = $2 where id = $1', [rua.id, token]);
    guardar('pagina · com o de fora', (await b.s.entregador.rastreioPublico(token) as any).deFora);
  });

  it('a loja que nunca chamou ninguém, e os ajustes', async () => {
    const r = await b.rede();
    guardar('corridas · nenhuma', await b.s.corridas.lista(r.presidente, null, {}, AGORA));
    guardar('quanto · nenhuma', await b.s.quanto.ver(r.presidente, null, {}, AGORA));
    guardar('ajustes · presidente', await b.s.ajustes.ler(r.presidente, null));
    guardar('ajustes · gerente', await b.s.ajustes.ler(r.gerente, r.lojas.n));
    guardar('ajustes · salvos', await b.s.ajustes.salvar(r.presidente, { esperaMin: 5, tetoDia: 10000 }));
    const conferir = () => b.s.ajustes.conferirServico(r.presidente, null, { unidadeId: r.lojas.c });
    b.ele.responde.preco = recusaDele('MerchantEasyDeliveryDisabled');
    guardar('servico · sem contrato', await conferir());
    b.ele.responde.preco = semResposta;
    guardar('servico · sem resposta', await conferir());
    b.ele.responde = {};
    guardar('servico · ligado', await conferir());
    guardar('ajustes · ligado', await b.s.ajustes.ler(r.presidente, null));
    guardar('servico · a outra loja', await b.s.ajustes.conferirServico(r.presidente, null, { unidadeId: r.lojas.n }));
    guardar('servico · desligado', await b.s.ajustes.desligarServico(r.presidente, null, { unidadeId: r.lojas.c }));
  });
});
