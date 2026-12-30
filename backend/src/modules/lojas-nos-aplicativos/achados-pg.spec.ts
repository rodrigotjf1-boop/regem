import { randomUUID } from 'node:crypto';
import { somarDias } from '../../common/horario-da-data';
import { MOTIVO_FORA_DE_VENDA } from '../../common/fora-de-venda';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { AplicativosRotina } from './aplicativos.rotina';
import { abrirABancada, as, DIA, doZero, servicosDa, SEMANA, turnosDoIfood, URL_PG, type Bancada, type Casa, type Servicos } from './aplicativos.semente.teste-spec';

// O QUE ESTÁ ERRADO EM CADA APLICATIVO no Postgres de verdade, com o iFood e a 99 falsos: a volta da rotina lê, compara e guarda; "não consegui
// ler" não abre nem fecha; a pausa do Regem e o dia especial não são erro; e uma empresa não vê a outra. A 646 entra inteira na bancada.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('achados-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('o que está errado em cada aplicativo (Postgres, aplicativos falsos)', () => {
  let b: Bancada;
  let s: Servicos;
  let rotina: AplicativosRotina;
  let casa: Casa;
  const volta = (hhmm: string, dia = DIA) => rotina.volta(as(hhmm, dia), casa.t);

  beforeAll(async () => {
    b = await abrirABancada('aplicativos_achados');
  }, 180_000);
  afterAll(() => b?.fechar());
  beforeEach(async () => {
    Object.assign(b.falsos, doZero());
    s = servicosDa(b);
    rotina = new AplicativosRotina(b.db, s.achados, s.leitura, s.conferencia);
    casa = await b.novaEmpresa();
  });

  it('a migration 646 vem toda conferida', () => {
    expect(b.conferencia646).toHaveLength(6);
    expect(b.conferencia646.filter((l) => !l.ok)).toEqual([]);
  });

  describe('a loja fechada na hora de abrir', () => {
    it('fechada às 11:06: vira achado com a hora em que devia ter aberto; aberta às 11:15, fecha sozinho, e o erro de outro dia é uma linha nova', async () => {
      b.falsos.aberta.ifood = false;
      expect(await volta('11:03')).toMatchObject({ lojas: 1, abriu: 0 });
      expect(await volta('11:06')).toMatchObject({ lojas: 1, abriu: 1 });
      expect(await casa.vivos()).toEqual(['loja_fechada:ifood:aberto']);
      const a = await casa.achado('loja_fechada', 'ifood');
      expect(a.visto).toMatchObject({ dia: DIA, deviaAbrir: '11:00', la: 'fechada', vendeNoTurno: null });
      expect(new Date(a.leitura_em).toISOString()).toBe(as('11:06').toISOString());
      expect(new Date(a.aberto_em).toISOString()).toBe(as('11:06').toISOString());

      b.falsos.aberta.ifood = true;
      expect(await volta('11:15')).toMatchObject({ abriu: 0, fechou: 1 });
      expect(await casa.vivos()).toEqual([]);
      b.falsos.aberta.ifood = false;
      await volta('11:06', somarDias(DIA, 1));
      expect((await casa.achado('loja_fechada', 'ifood')).id).not.toBe(a.id);
      expect(await b.q('select situacao from aplicativo_achado where unidade_id = $1 order by aberto_em', [casa.lojas[0]])).toEqual([{ situacao: 'resolvido' }, { situacao: 'aberto' }]);
    });

    it('o aplicativo que não responde não abre nem fecha nada, e a última leitura boa continua com a hora dela', async () => {
      b.falsos.cai = new Set(['ifood:loja', '99:loja']);
      expect(await volta('11:06')).toMatchObject({ abriu: 0, fechou: 0 });
      expect(await casa.vivos()).toEqual([]);

      b.falsos.cai = new Set(['99:loja']);
      b.falsos.aberta.ifood = false;
      await volta('11:11');
      expect(await casa.vivos()).toEqual(['loja_fechada:ifood:aberto']);
      b.falsos.cai = new Set(['ifood:loja', '99:loja']);
      expect(await volta('11:16')).toMatchObject({ abriu: 0, fechou: 0 });
      expect(await casa.vivos()).toEqual(['loja_fechada:ifood:aberto']);
      const [l] = await b.q(`select lido_em, tentado_em, erro_em, dados from aplicativo_leitura where unidade_id = $1 and aplicativo = 'ifood' and fonte = 'loja'`, [casa.lojas[0]]);
      expect([l.lido_em, l.tentado_em, l.erro_em].map((x) => new Date(x).toISOString())).toEqual([as('11:11'), as('11:16'), as('11:16')].map((x) => x.toISOString()));
      expect(l.dados.situacao).toBe('fechada');
    });

    it('a pausa do Regem valendo não é erro, e fecha o achado que havia; quando ela acaba, a leitura de antes não conta', async () => {
      b.falsos.aberta.ifood = false;
      await volta('11:06');
      const pausa = await inserir(b.q, 'pausa_canal', { id: randomUUID(), tenant_id: casa.t, unidade_id: casa.lojas[0], canal: 'ifood', ate: as('12:00').toISOString(), motivo: 'pico', pausado_em: as('11:07').toISOString() });
      expect(pausa).toBeTruthy();
      expect(await volta('11:10')).toMatchObject({ abriu: 0, fechou: 1 });
      expect(await volta('11:40')).toMatchObject({ abriu: 0 });
      // A pausa acabou às 12:00 e leva até 5 minutos para sair de lá: às 12:04 ainda não se conclui nada; às 12:10, sim.
      expect(await volta('12:04')).toMatchObject({ abriu: 0 });
      expect(await volta('12:10')).toMatchObject({ abriu: 1 });
    });

    it('reaberta antes da hora, a leitura feita durante a pausa não vale: nada abre até o aplicativo ser lido de novo', async () => {
      const id = randomUUID();
      await inserir(b.q, 'pausa_canal', { id, tenant_id: casa.t, unidade_id: casa.lojas[0], canal: 'ifood', ate: as('14:00').toISOString(), motivo: 'pedidos', pausado_em: as('11:07').toISOString() });
      b.falsos.aberta.ifood = false;
      await s.leitura.lerLoja(casa.t, casa.lojas[0], 'ifood', as('11:15'));
      // "Reabrir agora" apaga o fim e deixa a linha.
      await b.q('update pausa_canal set ate = null, updated_at = $2 where id = $1', [id, as('11:20').toISOString()]);
      expect(new Date((await b.q('select updated_at from pausa_canal where id = $1', [id]))[0].updated_at)).toEqual(as('11:20'));
      for (const hora of ['11:22', '11:26', '11:40']) expect(await s.achados.rever(casa.t, casa.lojas[0], as(hora))).toEqual({ abriu: [], fechou: [] });
      // Lida de novo, e ainda fechada: aí, sim.
      expect(await volta('11:41')).toMatchObject({ abriu: 1 });
      expect(await casa.vivos()).toEqual(['loja_fechada:ifood:aberto']);
    });

    it('o dia especial em que a loja não abre não é erro', async () => {
      await inserir(b.q, 'horario_especial', { tenant_id: casa.t, unidade_id: casa.lojas[0], data: DIA, nome: 'Aniversário da cidade', funcionamento: 'fechada', pausar_canais: false });
      b.falsos.aberta = { ifood: false, '99food': false };
      await volta('11:06');
      await volta('13:06');
      expect((await casa.vivos()).filter((x) => x.startsWith('loja_fechada'))).toEqual([]);
    });

    it('a 99 fechada "até eu dizer" não volta com a noite nem com o dia seguinte; aberta lá, a escolha acaba', async () => {
      b.falsos.aberta['99food'] = false;
      await volta('11:06');
      await b.q(`update aplicativo_achado set situacao = 'proposito', quieto_em = $2, quieto_ate = null where unidade_id = $1`, [casa.lojas[0], as('11:07').toISOString()]);
      await volta('23:30');
      await volta('11:06', somarDias(DIA, 1));
      expect(await casa.vivos()).toEqual(['loja_fechada:99food:proposito']);
      b.falsos.aberta['99food'] = true;
      await volta('11:40', somarDias(DIA, 1));
      expect(await casa.vivos()).toEqual([]);
    });
  });

  describe('o que o cardápio de cada um mostra', () => {
    it('o que acabou e segue à venda, o que voltou e segue pausado, e o preço: cada um no seu lugar, e só fecha com a leitura que mostra o certo', async () => {
      const acabou = await casa.produto({ nome: 'Batata', codigo: '10', ifood: 20, na99: 20 });
      const voltou = await casa.produto({ nome: 'Suco', codigo: '20', ifood: 9 });
      const caro = await casa.produto({ nome: 'Lanche', codigo: '30', ifood: 42, na99: 42 });
      await casa.estoque(acabou, true);
      await casa.estoque(voltou, true);
      await casa.estoque(voltou, false);
      await casa.filasAndaram();
      b.falsos.cardapio = { ifood: { 10: { preco: 20 }, 20: { preco: 9, pausado: true }, 30: { preco: 42 } }, '99food': { 10: { preco: 20 }, 30: { preco: 37 } } };
      await volta('11:10');
      expect(await casa.vivos()).toEqual(['preco:99food:aberto', 'sem_estoque:99food:aberto', 'sem_estoque:ifood:aberto', 'voltou:ifood:aberto']);
      expect((await casa.achado('preco', '99food')).visto).toMatchObject({ nome: 'Lanche', noRegem: 4200, noApp: 3700 });
      expect(await casa.achado('sem_estoque', 'ifood')).toMatchObject({ alvo: acabou, produto_id: acabou });
      expect((await casa.achado('voltou', 'ifood')).produto_id).toBe(voltou);
      expect((await casa.achado('preco', '99food')).alvo).toBe(caro);

      // Os aplicativos ficaram certos, mas a leitura nova não veio: nada fecha.
      b.falsos.cardapio = { ifood: { 10: { preco: 20, pausado: true }, 20: { preco: 9 }, 30: { preco: 42 } }, '99food': { 10: { preco: 20, pausado: true }, 30: { preco: 42 } } };
      b.falsos.cai = new Set(['ifood:cardapio', '99:cardapio']);
      await casa.passouUmTempo();
      await volta('12:20');
      expect(b.falsos.chamadas.filter((x) => x === 'ifood:cardapio')).toHaveLength(2);
      expect(await casa.vivos()).toHaveLength(4);
      b.falsos.cai = new Set();
      await casa.passouUmTempo();
      await volta('13:30');
      expect(await casa.vivos()).toEqual([]);
    });

    it('o prato tirado de venda que continua no ar é o mais grave, e o que está pausado lá não é "voltou"', async () => {
      const prato = await casa.produto({ nome: 'Prato', codigo: '10', ifood: 30, na99: 30 });
      await casa.estoque(prato, true, undefined, MOTIVO_FORA_DE_VENDA);
      await casa.filasAndaram();
      b.falsos.cardapio = { ifood: { 10: { preco: 30 } }, '99food': { 10: { preco: 30, pausado: true } } };
      await volta('11:10');
      expect(await casa.vivos()).toEqual(['fora_de_venda:ifood:aberto']);
      expect((await casa.achado('fora_de_venda', 'ifood')).visto.porque).toBe('tirado');
    });

    it('com a mudança ainda na fila do aplicativo, nada se conclui daquele produto', async () => {
      const p = await casa.produto({ nome: 'Batata', codigo: '10', ifood: 20 });
      await casa.filasAndaram();
      await casa.estoque(p, true);
      b.falsos.cardapio.ifood = { 10: { preco: 20 } };
      await volta('11:10');
      expect(await casa.vivos()).toEqual([]);
    });

    it('o preço "de propósito" fica guardado com quem disse, e volta quando o prazo de 30 dias passa', async () => {
      await casa.produto({ nome: 'Lanche', codigo: '30', ifood: 42 });
      await casa.filasAndaram();
      const dono = await casa.pessoa('Ana', 'presidente');
      b.falsos.cardapio.ifood = { 30: { preco: 45 } };
      await volta('11:10');
      const a = await casa.achado('preco', 'ifood');
      await s.conferencia.ignorar(casa.t, casa.lojas[0], { canal: 'ifood', tipo: 'item', chave: a.visto.chave, nome: 'Lanche', ate: somarDias(DIA, 29) }, { id: dono.colaboradorId!, perfil: 'presidente' });
      await s.achados.rever(casa.t, casa.lojas[0], as('11:12'));
      expect(await casa.achado('preco', 'ifood')).toMatchObject({ id: a.id, situacao: 'proposito', quieto_por: dono.colaboradorId, quieto_por_nome: 'Ana' });
      await b.q(`update conferencia_app_ignorado set ate = $2 where unidade_id = $1`, [casa.lojas[0], somarDias(DIA, -2)]);
      await s.achados.rever(casa.t, casa.lojas[0], as('11:20'));
      expect(await casa.achado('preco', 'ifood')).toMatchObject({ id: a.id, situacao: 'aberto', quieto_por: null, quieto_ate: null });
    });

    it('o que vende bem e está sem foto: pela conta dos 30 dias, feita uma vez por dia', async () => {
      const p = await casa.produto({ nome: 'Lanche', codigo: '30', ifood: 42 });
      const pouco = await casa.produto({ nome: 'Doce', codigo: '40', ifood: 12 });
      await casa.filasAndaram();
      for (let i = 1; i <= 8; i++) await casa.venda(casa.lojas[0], as('20:00', somarDias(DIA, -i)), i % 2 ? 'ifood' : null, [{ produto: p, quantidade: 4, preco: 42 }, { produto: pouco, quantidade: 1, preco: 12 }]);
      b.falsos.cardapio.ifood = { 30: { preco: 42 }, 40: { preco: 12 } };
      await volta('11:10');
      expect(await casa.vivos()).toEqual(['foto:ifood:aberto']);
      const [v] = await b.q(`select dados from aplicativo_leitura where unidade_id = $1 and aplicativo = 'regem' and fonte = 'vendas'`, [casa.lojas[0]]);
      expect(v.dados[p]).toEqual({ total: 32, por: { ifood: { quantidade: 16, centavos: 4200 } } });
    });
  });

  it('o horário da semana diferente no iFood, com os pedidos que ele fez perder; igual de novo, fecha', async () => {
    b.falsos.turnos = turnosDoIfood(SEMANA.map((h) => (h.dia === 0 ? { ...h, abre: '09:00' } : h)));
    await volta('11:10');
    expect(await casa.vivos()).toEqual(['horario:ifood:aberto']);
    expect((await casa.achado('horario', 'ifood')).visto).toMatchObject({ perdidos: 0, dias: [{ dia: 0, loja: '11:00 às 23:00', app: '09:00 às 23:00' }] });
    b.falsos.turnos = turnosDoIfood(SEMANA);
    await volta('12:20');
    expect(await casa.vivos()).toEqual([]);
  });

  it('o feriado que o iFood não sabe entra na lista com antecedência, e sai quando o dia passa', async () => {
    await inserir(b.q, 'horario_especial', { tenant_id: casa.t, unidade_id: casa.lojas[0], data: somarDias(DIA, 5), nome: 'Aniversário da cidade', funcionamento: 'fechada', pausar_canais: false });
    await volta('11:10');
    expect(await casa.vivos()).toEqual(['feriado:ifood:aberto']);
    await volta('11:10', somarDias(DIA, 6));
    expect((await casa.vivos()).filter((x) => x.startsWith('feriado'))).toEqual([]);
  });

  it('a TV que não leu o Regem depois que o produto acabou; ela lê, e o achado fecha', async () => {
    const p = await casa.produto({ nome: 'Torta', codigo: '50' });
    await casa.estoque(p, true);
    await b.q('update produto_pausa_estoque set updated_at = $2 where produto_id = $1', [p, as('11:00').toISOString()]);
    const [{ em }] = await b.q('select updated_at as em from produto_pausa_estoque where produto_id = $1', [p]);
    const saiu = new Date(em);
    await casa.tv(casa.lojas[0], new Date(saiu.getTime() - 5 * 60_000));
    const depois = (min: number) => new Date(saiu.getTime() + min * 60_000);
    await s.achados.rever(casa.t, casa.lojas[0], depois(5));
    expect(await casa.vivos()).toEqual([]);
    await s.achados.rever(casa.t, casa.lojas[0], depois(20));
    expect(await casa.vivos()).toEqual(['tv:regemboard:aberto']);
    await casa.tv(casa.lojas[0], depois(21));
    await s.achados.rever(casa.t, casa.lojas[0], depois(22));
    expect(await casa.vivos()).toEqual([]);
  });

  it('quanto a loja costuma vender no turno entra no peso só com três dias de venda: menos que isso, não se inventa', async () => {
    const p = await casa.produto({ nome: 'Lanche', codigo: '30', preco: 50 });
    for (const semanas of [1, 2]) await casa.venda(casa.lojas[0], as('12:00', somarDias(DIA, -7 * semanas)), 'ifood', [{ produto: p, quantidade: 2, preco: 50 }]);
    b.falsos.aberta.ifood = false;
    await volta('11:06');
    expect((await casa.achado('loja_fechada', 'ifood')).visto.vendeNoTurno).toBeNull();
    b.falsos.aberta.ifood = true;
    await volta('11:11');
    await casa.venda(casa.lojas[0], as('12:00', somarDias(DIA, -21)), 'ifood', [{ produto: p, quantidade: 5, preco: 50 }]);
    b.falsos.aberta.ifood = false;
    await volta('12:11');
    expect((await casa.achado('loja_fechada', 'ifood')).visto.vendeNoTurno).toBe(15000);
  });

  it('o aplicativo que a loja desligou não deixa achado para trás; sem saber se está ligado, nada muda', async () => {
    b.falsos.aberta = { ifood: false, '99food': false };
    await volta('11:06');
    expect(await casa.vivos()).toEqual(['loja_fechada:99food:aberto', 'loja_fechada:ifood:aberto']);
    const ligadas = s.orzuni.lojasLigadas;
    s.orzuni.lojasLigadas = async () => {
      throw new Error('caiu');
    };
    await volta('11:11');
    expect(await casa.vivos()).toHaveLength(2);
    s.orzuni.lojasLigadas = ligadas;
    await b.q('update orzuni_ligacao set revogada_em = now() where tenant_id = $1', [casa.t]);
    await b.q('update integracao set ativo = false where tenant_id = $1', [casa.t]);
    await volta('11:16');
    expect(await casa.vivos()).toEqual([]);
  });

  it('a 99 ligada à empresa sem dizer a loja: com duas lojas, não se compara; com uma, é ela', async () => {
    b.falsos.aberta['99food'] = false;
    const duas = await b.novaEmpresa({ lojas: ['Loja Norte', 'Loja Sul'], na99: 'empresa' });
    await rotina.volta(as('11:06'), duas.t);
    expect([await duas.vivos(duas.lojas[0]), await duas.vivos(duas.lojas[1])]).toEqual([[], []]);
    expect(await s.leitura.ligados(duas.t, duas.lojas[0])).toMatchObject({ '99food': false, da99SemLoja: true });
    const uma = await b.novaEmpresa({ na99: 'empresa' });
    await rotina.volta(as('11:06'), uma.t);
    expect(await uma.vivos()).toEqual(['loja_fechada:99food:aberto']);
  });

  it('a volta de uma empresa não toca na outra, e duas ao mesmo tempo abrem uma linha só', async () => {
    const outra = await b.novaEmpresa();
    b.falsos.aberta.ifood = false;
    await Promise.all([volta('11:06'), volta('11:06'), s.achados.rever(casa.t, casa.lojas[0], as('11:06'))]);
    expect(await casa.vivos()).toEqual(['loja_fechada:ifood:aberto']);
    expect(await outra.vivos()).toEqual([]);
    expect(await b.q('select count(*)::int as n from aplicativo_leitura where tenant_id = $1', [outra.t])).toEqual([{ n: 0 }]);
  });

  it('desligada, a volta de verdade não lê nem grava nada', async () => {
    b.falsos.aberta.ifood = false;
    delete process.env.LOJAS_NOS_APLICATIVOS;
    try {
      const vigiada = jest.spyOn(rotina, 'volta');
      await rotina.rodar();
      expect(vigiada).not.toHaveBeenCalled();
    } finally {
      process.env.LOJAS_NOS_APLICATIVOS = '1';
    }
    expect(b.falsos.chamadas).toEqual([]);
  });

  it('o que acabou há mais de 180 dias sai do banco', async () => {
    b.falsos.aberta.ifood = false;
    await volta('11:06');
    b.falsos.aberta.ifood = true;
    await volta('11:11');
    await volta('11:11', somarDias(DIA, 179));
    expect(await b.q('select 1 from aplicativo_achado where tenant_id = $1', [casa.t])).toHaveLength(1);
    await volta('11:12', somarDias(DIA, 180));
    expect(await b.q('select 1 from aplicativo_achado where tenant_id = $1', [casa.t])).toHaveLength(0);
  });
});
