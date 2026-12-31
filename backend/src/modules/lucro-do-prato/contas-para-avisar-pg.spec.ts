import { abrirOConsumo, tabelasDoConsumo, type OConsumo } from './consumo/consumo.bancada.teste-spec';
import { ContasParaAvisarService } from './contas-para-avisar.service';
import type { AvisoDasContas } from './contas-para-avisar';
import { MAQUININHA_DO_DESENHO, parte } from './desenho-das-taxas.teste-spec';
import { LucroParaAvisarService } from './lucro-para-avisar.service';
import { servicosDo, URL_PG } from './lucro.semente.teste-spec';
import { abrirAsTaxas, AGORA, HOJE, type AsTaxas } from './taxas/taxas.bancada.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O VALE, A MAQUININHA E AS CONTAS DE CONSUMO TÊM A AVISAR (LP5), no banco: do relatório da operadora e da conta lida até o fato que o Mister
// embrulha. Só os fatos: a quem vai e os botões estão nas provas do Mister.

const pg = URL_PG ? describe : describe.skip;
const limpo = (t: string): string => t.replace(/\u00a0/g, ' ');
const daqui = (minutos: number): Date => new Date(AGORA.getTime() + minutos * 60_000);

pg('o que as contas têm a avisar', () => {
  let b: AsTaxas;
  let c: OConsumo;
  let s: ContasParaAvisarService;
  beforeAll(async () => {
    b = await abrirAsTaxas('lucro_contas', { textos: [tabelasDoConsumo()] });
    c = await abrirOConsumo('', b);
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);
  beforeEach(async () => {
    Object.assign(process.env, { CONCILIACAO: '1', LUCRO_DO_PRATO: '1' });
    await b.lerANorma(HOJE);
    s = new ContasParaAvisarService(b.db, b.taxas, c.consumo);
  });
  const itens = async (parteDe: 'taxas' | 'consumo' | 'relogios', t: string, quando = AGORA): Promise<AvisoDasContas[]> => (await s.ler([t], quando))![parteDe]!.itens as AvisoDasContas[];
  const chaves = (l: AvisoDasContas[]): string[] => l.map((a) => a.chave.split(':')[0]).sort();

  it('o desenho: um aviso dos vales na Loja Centro e um da antecipação na Loja Norte, com os números da tela', async () => {
    const d = await b.semear();
    const [vales, antecipacao, ...mais] = await itens('taxas', d.t);
    expect(mais).toEqual([]);
    expect(vales).toMatchObject({ tenantId: d.t, de: 'vales', loja: { id: d.centro, sozinha: false }, titulo: 'Conferi os vales de dezembro, Loja Centro', dados: { mes: '2026-12', vale: 'vale sol' } });
    expect(limpo(vales.detalhe)).toContain('A Vale Sol cobrou 5,1%, e o limite é 3,6%. Veio também: Anuidade, R$ 29,90. Deu R$ 156,20 a mais.\nA Vale Verde levou 22 dias para pagar, e o limite é de 15.');
    const { antecipado, taxaDaAntecipacao } = MAQUININHA_DO_DESENHO;
    expect(antecipacao).toMatchObject({ de: 'antecipacao', loja: { id: d.norte }, chave: `antecipacao:${d.norte}:2026-12` });
    expect(limpo(antecipacao.titulo)).toBe(`A antecipação da maquininha custou R$ ${(parte(antecipado, taxaDaAntecipacao) / 100).toFixed(2).replace('.', ',')} em dezembro, Loja Norte`);
    // A mesma conta dita ao Mister e mostrada na tela.
    expect((await b.comoFaz(d.paulo).ler()).vales[0].aMaisCentavos).toBe(15_620);
  });

  it('com a conciliação desligada não há taxa a avisar; com os ajustes desligados, também não; sem a chave, nada responde', async () => {
    const d = await b.semear();
    delete process.env.CONCILIACAO;
    expect((await s.ler([d.t], AGORA))!.taxas).toEqual({ itens: [], naoLidas: [] });
    process.env.CONCILIACAO = '1';
    await b.q('insert into lucro_ajuste (tenant_id, conferir_vales, avisar_antecipacao) values ($1, false, false)', [d.t]);
    expect(await itens('taxas', d.t)).toEqual([]);
    delete process.env.LUCRO_DO_PRATO;
    expect(await s.ler([d.t], AGORA)).toBeNull();
  });

  it('sem nada mudar ninguém relê; a norma lida, o ajuste e a mensagem mandada fazem reler na volta seguinte', async () => {
    const d = await b.semear();
    await b.cadastrar(d.casa, 'Vale Sol');
    await b.lerANorma('2027-01-04');
    expect((await itens('taxas', d.t))[0].detalhe).toMatch(/lê a norma/);
    const leituras = jest.spyOn(b.taxas, 'paraAvisar');
    await itens('taxas', d.t, daqui(1));
    expect(leituras).not.toHaveBeenCalled();

    // A pessoa abriu a mensagem, a DMS leu no Console, e o aviso anda sozinho: é a novidade que faz sair a segunda mensagem.
    expect((await b.comoFaz(d.paulo).previa({ loja: d.centro, mes: '2026-12', operadora: 'Vale Sol' })).tipo).toBe('espera');
    const [esperando] = await itens('taxas', d.t, daqui(2));
    expect(esperando).toMatchObject({ passo: 1, detalhe: expect.stringMatching(/Já pedi a leitura/) });
    await b.lerANorma(HOJE);
    const [lida] = await itens('taxas', d.t, daqui(3));
    expect([lida.chave, lida.passo > esperando.passo, /A DMS leu a norma hoje/.test(lida.detalhe)]).toEqual([esperando.chave, true, true]);

    leituras.mockClear();
    await b.q('insert into lucro_ajuste (tenant_id, reclamar_desde, versao) values ($1, 5000, 2)', [d.t]);
    await itens('taxas', d.t, daqui(4));
    await itens('taxas', d.t, daqui(5));
    expect(leituras).toHaveBeenCalledTimes(1);
    leituras.mockRestore();
  });

  it('a mensagem mandada tira a operadora do aviso, e sem resposta no prazo volta como outro assunto', async () => {
    const d = await b.semear();
    const p = await b.comoFaz(d.paulo).previa({ loja: d.centro, mes: '2026-12', operadora: 'Vale Sol' });
    expect(p.tipo).toBe('copiar');
    await b.comoFaz(d.paulo).porFora(p.id);
    const [vales] = await itens('taxas', d.t);
    expect([vales.dados.vale, vales.detalhe.includes('Vale Sol')]).toEqual(['vale verde', false]);
    const [{ ate }] = await b.q(`select to_char(responder_ate, 'YYYY-MM-DD') as ate from lucro_reclamacao where id = $1`, [p.id]);
    const depois = new Date(Date.parse(`${ate}T12:00:00-03:00`) + 86_400_000);
    const cobrar = (await itens('taxas', d.t, depois)).find((a) => a.de === 'sem_resposta');
    expect(cobrar).toMatchObject({ chave: `resposta:${p.id}`, titulo: 'A Vale Sol não respondeu sobre o vale de dezembro, Loja Centro' });
    await b.comoFaz(d.paulo).desfecho(p.id, { desfecho: 'resolveu' });
    expect((await itens('taxas', d.t, depois)).some((a) => a.de === 'sem_resposta')).toBe(false);
  });

  it('a conta de água que subiu, a água que correu, as quedas e a fidelidade: cada uma com a sua frase, e a luz normal calada', async () => {
    const r = await c.rede();
    await c.aguaDoDesenho(r.casa, r.centro);
    await c.luzDoDesenho(r.casa, r.centro);
    await c.internetDoDesenho(r.casa, r.norte);
    // As três quedas do desenho dão R$ 1,70 de desconto: menos que o mínimo, e ficam só na tela.
    expect(chaves(await itens('consumo', r.t))).toEqual(['conta', 'fidelidade']);
    await c.queda(r.casa, r.norte, Date.parse('2026-12-14T10:00:00-03:00'), 48 * 60);
    const lidos = await itens('consumo', r.t);
    expect(chaves(lidos)).toEqual(['conta', 'fidelidade', 'internet']);
    const de = (qual: string) => lidos.find((a) => a.de === qual)!;
    expect(de('conta')).toMatchObject({ titulo: 'A água gastou 43,6% a mais por dia em dezembro, Loja Centro', rota: `/financeiro?consumo=agua&loja=${r.centro}`, dados: { conta: 'agua' } });
    expect(limpo(de('internet').detalhe)).toMatch(/^Foram 54h40 sem o serviço, no total\. Dá para pedir R\$ 13,95 de desconto na conta/);
    expect(de('internet').titulo).toBe('A internet caiu 4 vezes em dezembro, Loja Norte');
    expect(de('fidelidade')).toMatchObject({ titulo: 'A fidelidade da internet acaba em 06/03, Loja Norte', dia: '2027-03-06' });

    // As duas fotos mostram que a água corre: a conta segue, e a água vira assunto próprio.
    await c.relogio.pedir(r.paulo, r.centro, { loja: r.centro }, AGORA);
    const [{ id }] = await b.q('select id::text as id from lucro_relogio where tenant_id = $1', [r.t]);
    await b.q(`update lucro_relogio set situacao = 'feito', fechou_centesimos = 128460, fechou_em = '2027-01-05T02:40:00Z', abriu_centesimos = 128542, abriu_em = '2027-01-05T11:10:00Z', versao = 3 where id = $1`, [id]);
    const correu = (await itens('consumo', r.t, daqui(1))).find((a) => a.de === 'agua')!;
    expect(correu).toMatchObject({ chave: `agua:${id}`, titulo: 'A água correu com a loja fechada, Loja Centro' });
    expect(correu.detalhe).toMatch(/820 litros/);
    await b.q('update lucro_relogio set resolvido_em = now(), versao = 4 where id = $1', [id]);
    expect((await itens('consumo', r.t, daqui(2))).some((a) => a.de === 'agua')).toBe(false);
  });

  it('o pedido das fotos vale para a loja dele, sem reais, e some quando a noite foi medida', async () => {
    const r = await c.rede();
    await c.relogio.pedir(r.paulo, r.norte, { loja: r.norte }, AGORA);
    const [a, ...mais] = await itens('relogios', r.t);
    expect(mais).toEqual([]);
    expect(a).toMatchObject({ tipo: 'relogio_agua', loja: { id: r.norte, nome: 'Loja Norte', sozinha: false }, titulo: 'Preciso de duas fotos do relógio da água, Loja Norte', rota: `/financeiro?consumo=relogio&loja=${r.norte}` });
    expect(a.detalhe).not.toMatch(/R\$/);
    await b.q(`update lucro_relogio set situacao = 'cancelado' where tenant_id = $1`, [r.t]);
    expect(await itens('relogios', r.t)).toEqual([]);
  });

  it('a parte que falha volta nula ou "não li", e as outras saem; o serviço do lucro só repassa', async () => {
    const [d, r] = [await b.semear(), await c.rede()];
    await c.relogio.pedir(r.paulo, r.centro, { loja: r.centro }, AGORA);
    const quebrado = new ContasParaAvisarService(b.db, { paraAvisar: () => Promise.reject(new Error('fora do ar')) } as any, c.consumo);
    const lidas = (await quebrado.ler([d.t, r.t], AGORA))!;
    expect([lidas.taxas, lidas.relogios!.itens.length]).toEqual([{ itens: [], naoLidas: [d.t] }, 1]);
    const semBanco = new ContasParaAvisarService({ execute: () => Promise.reject(new Error('sem conexão')) } as any, b.taxas, c.consumo);
    expect(await semBanco.ler(null, AGORA)).toEqual({ taxas: null, consumo: null, relogios: null });
    const { custos, quadro } = servicosDo(b);
    expect((await new LucroParaAvisarService(b.db, custos, quadro, s).contas([d.t], AGORA))!.taxas!.itens).toHaveLength(2);
    expect(await new LucroParaAvisarService(b.db, custos, quadro).contas([d.t], AGORA)).toBeNull();
  });
});
