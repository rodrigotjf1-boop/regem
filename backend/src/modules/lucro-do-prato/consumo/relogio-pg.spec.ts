import { randomUUID } from 'node:crypto';
import { RELOGIO_DO_DESENHO } from '../desenho-das-taxas.teste-spec';
import { recusado, URL_PG } from '../lucro.semente.teste-spec';
import { abrirOConsumo, AGORA, em, JPG, type OConsumo } from './consumo.bancada.teste-spec';
import { LEITURAS_DO_RELOGIO_POR_DIA, RelogioFotoService } from './relogio-foto.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RELÓGIO DA ÁGUA num Postgres de verdade (LP-13): quando ele é pedido, quem manda os dois números, o que não vale como noite, e a foto que só
// propõe. Guarda-se o número, a hora e quem mandou: a foto, nunca.

const pg = URL_PG ? describe : describe.skip;
const DIA = 86_400_000;

pg('o relógio da água', () => {
  let b: OConsumo;
  let d: Awaited<ReturnType<OConsumo['rede']>>;
  beforeAll(async () => {
    b = await abrirOConsumo('lucro_relogio');
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);
  beforeEach(async () => {
    process.env.LUCRO_DO_PRATO = '1';
    Object.assign(b.graph, { ligacao: { id: 'ligação de teste' }, escrito: '1284,60 m³', falha: null, chamadas: [] });
    b.agora(AGORA);
    d = await b.rede();
  });

  const { fechou, abriu } = RELOGIO_DO_DESENHO;
  const pedidos = () => b.q('select unidade_id, motivo, mes::text, dia::text, situacao, versao, fechou_centesimos, abriu_centesimos from lucro_relogio where tenant_id = $1 order by pedido_em, id', [d.t]);
  const pedir = () => b.comoFaz(d.paulo).pedir({ loja: d.centro });
  /** O pedido com a primeira foto, às 23h40 da noite do desenho. */
  const comAPrimeira = async () => {
    b.agora(fechou.em);
    const r = await pedir();
    return b.comoFaz(d.marina).fechou(r.id, { numero: '1.284,60', versao: r.versao });
  };

  describe('as duas fotos', () => {
    it('o presidente pede, a gerente manda os dois números, e a noite do desenho dá 820 litros', async () => {
      b.agora(fechou.em);
      const r = await pedir();
      expect(r).toMatchObject({ passo: 'fechar', motivo: 'pessoa', porQue: 'Paulo pediu', loja: 'Loja Centro', versao: 1, repetido: false });
      expect((await b.comoFaz(d.marina).ler()).pede).toEqual([{ tipo: 'fotos', alvo: r.id, titulo: 'As duas fotos do relógio da água', texto: 'Uma hoje, ao fechar. A outra amanhã, ao abrir, antes de usar a água.' }]);
      const primeira = await b.comoFaz(d.marina).fechou(r.id, { numero: '1284,60', versao: 1 });
      expect(primeira).toMatchObject({ passo: 'abrir', versao: 2, fechou: { numero: '1.284,60', em: fechou.em.toISOString(), por: 'Marina' } });
      b.agora(abriu.em);
      const segunda = await b.comoFaz(d.marina).abriu(r.id, { numero: '1.285,42', versao: 2 });
      expect(segunda).toMatchObject({ passo: 'feito', versao: 3, agua: { litros: 820, oQue: 'correu' }, abriu: { em: abriu.em.toISOString() } });
      const t = await b.comoFaz(d.paulo).ler();
      expect(t.faixa).toMatchObject({ titulo: 'A água correu com a loja fechada, Loja Centro', texto: 'Foram 820 litros numa noite, pelas duas fotos do relógio.' });
      expect(t.pede[0]).toMatchObject({ tipo: 'agua_correu', alvo: r.id });
      expect((await b.comoFaz(d.marina).ler()).pede).toEqual([]);
      expect(await b.comoFaz(d.paulo).resolver(r.id, { versao: 3 })).toMatchObject({ resolvidoPor: 'Paulo', versao: 4 });
      expect((await b.comoFaz(d.paulo).ler()).pede).toEqual([]);
      expect((await b.trilha(d.t, 'mandou_a_segunda_foto_do_relogio'))[0].detalhe).toMatchObject({ fechou: '1.284,60', abriu: '1.285,42', litros: 820 });
      for (const acao of ['pediu_as_fotos_do_relogio', 'mandou_a_primeira_foto_do_relogio', 'resolveu_a_agua_da_noite']) expect(await b.trilha(d.t, acao)).toHaveLength(1);
    });

    it('o mesmo toque duas vezes não grava de novo; a versão velha com outro número recebe o aviso', async () => {
      b.agora(fechou.em);
      const r = await pedir();
      expect(await pedir()).toMatchObject({ id: r.id, repetido: true });
      const g = b.comoFaz(d.marina);
      await g.fechou(r.id, { numero: '1284,60', versao: 1 });
      expect(await g.fechou(r.id, { numero: '1.284,6', versao: 1 })).toMatchObject({ versao: 2 });
      expect(await recusado(g.fechou(r.id, { numero: '1290,00', versao: 1 }))).toMatchObject({ status: 409, code: 'RELOGIO_MUDOU' });
      b.agora(abriu.em);
      await g.abriu(r.id, { numero: '1285,42', versao: 2 });
      expect(await g.abriu(r.id, { numero: '1285,42', versao: 2 })).toMatchObject({ versao: 3, passo: 'feito' });
      expect(await recusado(g.abriu(r.id, { numero: '1285,42', versao: 3 }))).toMatchObject({ status: 409, code: 'RELOGIO_FECHADO' });
      expect(await b.trilha(d.t, 'mandou_a_segunda_foto_do_relogio')).toHaveLength(1);
      expect(await b.trilha(d.t, 'pediu_as_fotos_do_relogio')).toHaveLength(1);
    });

    it('a segunda foto cedo, tarde, para trás ou sem a primeira não vira uma noite', async () => {
      const g = b.comoFaz(d.marina);
      b.agora(fechou.em);
      const r = await pedir();
      expect(await recusado(g.abriu(r.id, { numero: '1285,42', versao: 1 }))).toMatchObject({ status: 409, code: 'FALTA_A_PRIMEIRA' });
      await g.fechou(r.id, { numero: '1284,60', versao: 1 });
      b.agora(fechou.em.getTime() + 3_600_000);
      expect(await recusado(g.abriu(r.id, { numero: '1284,70', versao: 2 }))).toMatchObject({ code: 'LEITURA_CEDO' });
      b.agora(abriu.em);
      const paraTras = await recusado(g.abriu(r.id, { numero: '1284,59', versao: 2 }));
      expect(paraTras).toMatchObject({ code: 'LEITURA_PARA_TRAS', message: expect.stringContaining('(1.284,60)') });
      b.agora(fechou.em.getTime() + 21 * 3_600_000);
      expect(await recusado(g.abriu(r.id, { numero: '1285,42', versao: 2 }))).toMatchObject({ code: 'LEITURA_TARDE' });
      // A noite que passou se refaz com outra primeira foto, no mesmo pedido.
      expect((await b.comoFaz(d.marina).ler()).pede[0].texto).toBe('A primeira foto já passou da noite dela. Tire outra hoje, ao fechar.');
      expect(await g.fechou(r.id, { numero: '1286,00', versao: 2 })).toMatchObject({ passo: 'abrir', refazer: false, versao: 3 });
      expect(await pedidos()).toMatchObject([{ situacao: 'aberto', fechou_centesimos: 128_600, abriu_centesimos: null }]);
    });

    it('o número que não é de relógio, o corpo torto e o pedido de outra loja são recusados sem gravar', async () => {
      const r = await comAPrimeira();
      const g = b.comoFaz(d.marina);
      for (const numero of ['12a4', '-5', '1284.60', '123456,00']) expect(await recusado(g.fechou(r.id, { numero, versao: 2 }))).toMatchObject({ status: 400, code: 'NUMERO_INVALIDO' });
      for (const corpo of [{ numero: 1284.6, versao: 2 }, { numero: '1284,60' }, { numero: '', versao: 2 }, { numero: '1284,60', versao: 2, litros: 9 }]) expect(await recusado(g.fechou(r.id, corpo))).toMatchObject({ status: 400, code: 'CORPO_INVALIDO' });
      expect(await recusado(b.comoFaz(d.gil).fechou(r.id, { numero: '1284,60', versao: 2 }))).toMatchObject({ status: 404, code: 'RELOGIO_NAO_ENCONTRADO' });
      expect(await recusado(g.fechou(randomUUID(), { numero: '1284,60', versao: 2 }))).toMatchObject({ status: 404 });
      expect((await recusado(g.fechou('torto', { numero: '1284,60', versao: 2 }))).status).toBe(400);
      const ana = { ...(await d.casa.pessoa('Ana', 'execucao', { unidade: d.centro })), unidadeId: d.centro } as any;
      expect(await recusado(b.comoFaz(ana).fechou(r.id, { numero: '1284,60', versao: 2 }))).toMatchObject({ status: 403, code: 'SO_GESTAO' });
      expect(await pedidos()).toMatchObject([{ versao: 2, fechou_centesimos: 128_460 }]);
    });

    it('pedir, cancelar e dizer que resolveu são do presidente; cancelado sai da tela e deixa pedir outro', async () => {
      const r = await comAPrimeira();
      const [p, g] = [b.comoFaz(d.paulo), b.comoFaz(d.marina)];
      for (const f of [() => g.pedir({ loja: d.centro }), () => g.cancelar(r.id, { versao: 2 }), () => g.resolver(r.id, { versao: 2 })]) expect((await recusado(f())).status).toBe(403);
      expect(await recusado(p.resolver(r.id, { versao: 2 }))).toMatchObject({ status: 409, code: 'FALTAM_AS_FOTOS' });
      await p.cancelar(r.id, { versao: 2 });
      expect(await p.cancelar(r.id, { versao: 2 })).toMatchObject({ versao: 3 });
      expect((await p.ler()).relogios).toEqual([]);
      expect(await recusado(g.abriu(r.id, { numero: '1285,42', versao: 3 }))).toMatchObject({ code: 'RELOGIO_FECHADO' });
      expect(await pedir()).toMatchObject({ repetido: false, passo: 'fechar' });
    });

    it('dois pedidos e duas segundas fotos ao mesmo tempo viram um pedido e uma noite', async () => {
      b.agora(fechou.em);
      const abertos = await Promise.all([pedir(), pedir(), pedir()]);
      expect(new Set(abertos.map((r) => r.id)).size).toBe(1);
      expect(abertos.filter((r) => !r.repetido)).toHaveLength(1);
      const { id } = abertos[0];
      await b.comoFaz(d.marina).fechou(id, { numero: '1284,60', versao: 1 });
      b.agora(abriu.em);
      const r = await b.comTudoNaFila((c) => c.query('select 1 from lucro_relogio where id = $1 for update', [id]), 2, () => ['1285,42', '1285,50'].map((numero) => b.comoFaz(d.marina).abriu(id, { numero, versao: 2 })));
      expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((r.find((x) => x.status === 'rejected') as any).reason.getResponse()).toMatchObject({ code: 'RELOGIO_MUDOU' });
      expect(await b.trilha(d.t, 'mandou_a_segunda_foto_do_relogio')).toHaveLength(1);
    });
  });

  describe('quando ele é pedido sozinho', () => {
    const volta = (rotina = b.rotinaDoRelogio()) => rotina.volta(AGORA, d.t);

    it('a conta de água que subiu pede uma vez por conta, na loja dela', async () => {
      await b.aguaDoDesenho(d.casa, d.centro);
      await b.conta(d.casa, d.norte, { tipo: 'agua', mes: '2026-11', dias: 30, consumo: 27, centavos: 74_210 });
      await b.conta(d.casa, d.norte, { tipo: 'agua', mes: '2026-12', dias: 30, consumo: 28, centavos: 76_000 });
      expect(await volta()).toEqual({ pelaConta: 1, daSemana: 0, falharam: 0 });
      expect(await volta()).toMatchObject({ pelaConta: 0 });
      expect(await pedidos()).toEqual([{ unidade_id: d.centro, motivo: 'conta', mes: '2026-12-01', dia: '2027-01-05', situacao: 'aberto', versao: 1, fechou_centesimos: null, abriu_centesimos: null }]);
      expect((await b.comoFaz(d.marina).ler()).relogios[0].porQue).toBe('A conta de água de dezembro subiu');
      // Cancelado, o mês não volta a pedir.
      await b.q("update lucro_relogio set situacao = 'cancelado' where tenant_id = $1", [d.t]);
      expect(await volta()).toMatchObject({ pelaConta: 0 });
    });

    it('a luz que subiu, a água dentro do ajuste e a conta de um mês antigo não pedem nada; mudar o ajuste faz olhar de novo', async () => {
      await b.conta(d.casa, d.centro, { tipo: 'luz', mes: '2026-11', dias: 30, consumo: 100, centavos: 1 });
      await b.conta(d.casa, d.centro, { tipo: 'luz', mes: '2026-12', dias: 30, consumo: 900, centavos: 1 });
      await b.conta(d.casa, d.norte, { tipo: 'agua', mes: '2026-11', dias: 30, consumo: 100, centavos: 1 });
      await b.conta(d.casa, d.norte, { tipo: 'agua', mes: '2026-12', dias: 30, consumo: 115, centavos: 1 });
      const rotina = b.rotinaDoRelogio();
      expect(await volta(rotina)).toMatchObject({ pelaConta: 0 });
      await b.q('insert into lucro_ajuste (tenant_id, consumo_acima) values ($1, 10)', [d.t]);
      expect(await volta(rotina)).toMatchObject({ pelaConta: 1 });
      const outra = await b.novaEmpresa();
      await b.conta(outra, outra.lojas[0], { tipo: 'agua', mes: '2026-05', dias: 30, consumo: 10, centavos: 1 });
      await b.conta(outra, outra.lojas[0], { tipo: 'agua', mes: '2026-06', dias: 30, consumo: 90, centavos: 1 });
      await b.conta(outra, outra.lojas[0], { tipo: 'agua', mes: '2026-12', dias: 30, consumo: 90, centavos: 1, lidaEm: new Date(AGORA.getTime() - 40 * DIA) });
      expect(await rotina.volta(AGORA, outra.t)).toMatchObject({ pelaConta: 0 });
    });

    it('quem já mediu uma noite depois de a conta chegar não é chamado de novo', async () => {
      const r = await comAPrimeira();
      b.agora(abriu.em);
      await b.comoFaz(d.marina).abriu(r.id, { numero: '1284,60', versao: 2 });
      await b.aguaDoDesenho(d.casa, d.centro);
      expect(await volta()).toMatchObject({ pelaConta: 0 });
    });

    it('toda semana, só com o ajuste, e só sete dias depois do último pedido', async () => {
      expect(await volta()).toMatchObject({ daSemana: 0 });
      await b.q('insert into lucro_ajuste (tenant_id, agua_semanal) values ($1, true)', [d.t]);
      expect(await volta()).toMatchObject({ daSemana: 2 });
      await b.q("update lucro_relogio set situacao = 'cancelado' where tenant_id = $1", [d.t]);
      const rotina = b.rotinaDoRelogio();
      expect(await rotina.volta(new Date(AGORA.getTime() + 6 * DIA), d.t)).toMatchObject({ daSemana: 0 });
      expect(await rotina.volta(new Date(AGORA.getTime() + 8 * DIA), d.t)).toMatchObject({ daSemana: 2 });
      // Duas réplicas na mesma hora: os índices seguram.
      await b.q("update lucro_relogio set situacao = 'cancelado' where tenant_id = $1", [d.t]);
      const depois = new Date(AGORA.getTime() + 20 * DIA);
      const voltas = await Promise.all([b.rotinaDoRelogio().volta(depois, d.t), b.rotinaDoRelogio().volta(depois, d.t)]);
      expect(voltas.reduce((n, v) => n + v.daSemana, 0)).toBe(2);
    });

    it('com a chave desligada, a rotina nem olha', async () => {
      delete process.env.LUCRO_DO_PRATO;
      const rotina = b.rotinaDoRelogio();
      const olhou = jest.spyOn(rotina, 'volta');
      await rotina.rodar();
      expect(olhou).not.toHaveBeenCalled();
    });
  });

  describe('a foto', () => {
    it('só propõe o número: nada fica gravado até a pessoa confirmar', async () => {
      b.agora(fechou.em);
      const r = await pedir();
      expect(await b.comoFaz(d.marina).foto(r.id)).toEqual({ numero: '1.284,60', motivo: 'lida', texto: 'Li 1.284,60. É isso?' });
      expect(b.graph.chamadas[0]).toMatchObject([d.t, { id: 'ligação de teste' }, { mime: 'image/jpeg' }, 10_000, expect.any(Function), { prefixoDaChave: 'regem-graph-relogio' }]);
      expect(await pedidos()).toMatchObject([{ versao: 1, fechou_centesimos: null }]);
    });

    it('sem certeza, sem a ligação, com demora ou falha, a pessoa escreve o número', async () => {
      const r = await pedir();
      const g = b.comoFaz(d.marina);
      b.graph.escrito = '1284,60 m³ e 1290,10 m³';
      expect(await g.foto(r.id)).toMatchObject({ numero: null, motivo: 'sem_numero' });
      b.graph.falha = 'demora';
      expect(await g.foto(r.id)).toMatchObject({ numero: null, motivo: 'demorou' });
      b.graph.falha = 'erro';
      expect(await g.foto(r.id)).toMatchObject({ numero: null, motivo: 'sem_leitura' });
      Object.assign(b.graph, { falha: null, ligacao: null, chamadas: [] });
      expect(await g.foto(r.id)).toMatchObject({ motivo: 'sem_leitura', texto: 'Não consegui ler a foto agora. Escreva o que está no relógio.' });
      expect(b.graph.chamadas).toEqual([]);
    });

    it('o que não é foto, o pedido de outra loja e o que já fechou não gastam uma leitura', async () => {
      const r = await pedir();
      const g = b.comoFaz(d.marina);
      for (const file of [undefined, { ...JPG, buffer: Buffer.from('texto') }, { ...JPG, buffer: Buffer.from('%PDF-1.7 conta') }]) expect(await recusado(g.foto(r.id, file ?? null))).toMatchObject({ status: 400, code: 'FOTO_INVALIDA' });
      expect(await recusado(b.comoFaz(d.gil).foto(r.id))).toMatchObject({ status: 404 });
      await b.comoFaz(d.paulo).cancelar(r.id, { versao: 1 });
      expect(await recusado(g.foto(r.id))).toMatchObject({ code: 'RELOGIO_FECHADO' });
      expect(b.graph.chamadas).toEqual([]);
    });

    it('no teto do dia a foto nem sai daqui, e no dia seguinte volta a ler', async () => {
      const r = await pedir();
      const foto = new RelogioFotoService(b.relogio, b.graph as any);
      const ler = () => foto.ler(d.marina, d.centro, r.id, JPG as any);
      for (let i = 0; i < LEITURAS_DO_RELOGIO_POR_DIA; i++) await ler();
      expect(await ler()).toMatchObject({ motivo: 'sem_leitura' });
      expect(b.graph.chamadas).toHaveLength(LEITURAS_DO_RELOGIO_POR_DIA);
      b.agora(em('2027-01-06', '09:00'));
      expect(await ler()).toMatchObject({ motivo: 'lida' });
    });
  });
});
