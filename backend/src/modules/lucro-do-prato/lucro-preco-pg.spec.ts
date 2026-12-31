import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { AuthUser } from '../../auth/auth-user';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import type { Gravacao } from './mudanca-de-preco';
import { abrirABancada, PIN, PIN_ERRADO, recusado, semearODesenho, servicosDo, URL_PG, type Bancada, type Desenho } from './lucro.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PREÇO QUE MUDA PELO LUCRO DO PRATO (LP-5 e LP-6), no banco: a prévia e a gravação iguais, o PIN, o preço que mudou no meio, a repetição do
// mesmo toque, o tudo ou nada, o resultado de cada aplicativo e a volta por 30 dias.

const comBanco = URL_PG ? describe : describe.skip;

comBanco('mudar o preço pelo lucro do prato, e voltar', () => {
  let b: Bancada;
  let s: ReturnType<typeof servicosDo>;
  /** Cada prova tem a sua loja do desenho: nenhuma vê o preço que a outra mudou. */
  const loja = async (): Promise<Desenho & { u: AuthUser; gerente: AuthUser }> => {
    const d = await semearODesenho(b);
    return { ...d, u: await d.casa.pessoa('Presidente', 'presidente', { pin: true }), gerente: await d.casa.pessoa('Gerente', 'gerente', { unidade: d.loja, valores: true, pin: true }) };
  };
  const precos = async (produto: string) =>
    (await b.q('select preco_venda::float8 as balcao, preco_cardapio::float8 as cardapio, preco_ifood::float8 as ifood, preco_99::float8 as n99 from produto where id = $1', [produto]))[0];
  const corpo = (mudancas: Gravacao[], mais: Record<string, unknown> = {}) => ({ chave: randomUUID(), mudancas, pin: PIN, ...mais });
  const quantas = async (t: string) => (await b.q('select count(*)::int as n from lucro_mudanca where tenant_id = $1', [t]))[0].n;

  beforeAll(async () => {
    b = await abrirABancada('lucro_preco');
    s = servicosDo(b);
  }, 120_000);
  afterAll(() => b?.fechar(), 60_000);

  it('a prévia mostra o antes e o depois de cada lugar e o que se grava, e não grava nada; mudar grava exatamente aquilo', async () => {
    const { t, id, u } = await loja();
    const previa = await s.preco.previa(u, null, { mudancas: [{ prato: id.exec, lugar: 'ifood', para: 4090 }] });
    expect(previa).toMatchObject({ quantos: 1, volta: 46620, frase: 'mudar 1', voltaAte: '2027-02-04' });
    expect(previa.pratos[0]).toMatchObject({
      nome: 'Executivo de carne', soNoRegem: [], naPromocao: false, gravar: [{ prato: id.exec, lugar: 'ifood', de: 3690, para: 4090 }],
      efeitos: [{ lugar: 'ifood', de: 3690, para: 4090, antes: { sobra: 928 }, depois: { sobra: 1243 }, volta: 46620 }],
    });
    expect([await precos(id.exec), await quantas(t)]).toEqual([{ balcao: 34.9, cardapio: null, ifood: 36.9, n99: 36.9 }, 0]);

    const feita = await s.preco.mudar(u, null, corpo(previa.pratos[0].gravar));
    expect(await precos(id.exec)).toEqual({ balcao: 34.9, cardapio: null, ifood: 40.9, n99: 36.9 });
    expect(feita).toMatchObject({ quem: 'Presidente', voltaDe: null, podemVoltar: 1, precos: [{ prato: id.exec, nome: 'Executivo de carne', lugar: 'ifood', de: 3690, para: 4090, volta: 'da' }] });
    // A loja recebe na hora, e a trilha diz quem, de quanto para quanto, e por onde.
    expect(s.naLoja).toContainEqual([id.exec]);
    const trilha = (await b.trilha(t, 'mudou_preco_do_canal')).filter((l) => l.detalhe.origem);
    expect(trilha).toEqual([{ actor_id: u.colaboradorId, entidade_id: id.exec, detalhe: { nome: 'Executivo de carne', canal: 'ifood', de: '36.90', para: '40.90', origem: 'lucro_do_prato' } }]);
    // O quadro já é o do preço novo, e a prévia do preço que já vale não tem o que mudar.
    expect(await recusado(s.preco.previa(u, null, { mudancas: [{ prato: id.exec, lugar: 'ifood', para: 4090 }] }))).toMatchObject({ status: 400, code: 'NADA_MUDA' });
  });

  it('o balcão com o cardápio digital em branco muda os dois, e a prévia diz; o cardápio que volta a ficar em branco segue o do balcão', async () => {
    const { id, u } = await loja();
    const doBalcao = await s.preco.previa(u, null, { mudancas: [{ prato: id.suco, lugar: 'balcao', para: 1300 }] });
    expect(doBalcao.pratos[0].efeitos.map((e) => [e.lugar, e.de, e.para])).toEqual([['balcao', 1200, 1300], ['cardapio', 1200, 1300]]);
    expect(doBalcao.pratos[0].gravar).toEqual([{ prato: id.suco, lugar: 'balcao', de: 1200, para: 1300 }]);

    await s.preco.mudar(u, null, corpo([{ prato: id.suco, lugar: 'cardapio', de: null, para: 1500 }]));
    const emBranco = await s.preco.previa(u, null, { mudancas: [{ prato: id.suco, lugar: 'cardapio', para: null }] });
    expect(emBranco.pratos[0].efeitos.map((e) => [e.lugar, e.de, e.para])).toEqual([['cardapio', 1500, 1200]]);
  });

  it('sem o PIN a tela é avisada; o PIN errado conta a tentativa e não muda preço; no quinto erro, para', async () => {
    const { t, id, u } = await loja();
    const mudanca: Gravacao[] = [{ prato: id.exec, lugar: 'ifood', de: 3690, para: 4090 }];
    expect(await recusado(s.preco.mudar(u, null, corpo(mudanca, { pin: undefined })))).toMatchObject({ status: 400, code: 'FALTA_PIN' });
    for (const restam of [4, 3, 2, 1])
      expect(await recusado(s.preco.mudar(u, null, corpo(mudanca, { pin: PIN_ERRADO })))).toMatchObject({ status: 403, code: 'PIN_ERRADO', details: { restam } });
    expect(await recusado(s.preco.mudar(u, null, corpo(mudanca, { pin: PIN_ERRADO })))).toMatchObject({ status: 403, code: 'PIN_BLOQUEADO' });
    // Nem o certo passa mais aqui: cinco erros em 24 horas.
    expect((await recusado(s.preco.mudar(u, null, corpo(mudanca)))).code).toMatch(/^PIN_(BLOQUEADO|TRAVADO)$/);
    expect([(await precos(id.exec)).ifood, await quantas(t)]).toEqual([36.9, 0]);
    expect((await b.trilha(t, 'lucro_preco_pin_errado')).map((l) => l.detalhe)).toEqual([4, 3, 2, 1, 0].map((restam) => ({ em: 'preco', restam })));
  });

  it('quem mudou o preço no meio ganha: 409 com o de agora, antes do PIN e também quando os dois chegam juntos', async () => {
    const { t, id, u } = await loja();
    await b.q('update produto set preco_ifood = 38.90 where id = $1', [id.exec]);
    expect(await recusado(s.preco.mudar(u, null, corpo([{ prato: id.exec, lugar: 'ifood', de: 3690, para: 4090 }], { pin: undefined })))).toMatchObject({
      status: 409, code: 'PRECO_MUDOU', details: [{ prato: id.exec, nome: 'Executivo de carne', lugar: 'ifood', agora: 3890 }],
    });
    // Duas pessoas com o mesmo preço na tela, na mesma hora: um muda, e o outro é avisado com o de agora.
    const [de, a, c] = [3890, 4090, 4190];
    const rs = await b.comTudoNaFila(b.vezDaEmpresa(t), 2, () => [a, c].map((para) => s.preco.mudar(u, null, corpo([{ prato: id.exec, lugar: 'ifood', de, para }]))));
    const [certo, recusada] = [rs.filter((r) => r.status === 'fulfilled'), rs.filter((r) => r.status === 'rejected')] as [PromiseFulfilledResult<any>[], PromiseRejectedResult[]];
    expect([certo.length, recusada.length]).toEqual([1, 1]);
    const { para } = certo[0].value.precos[0];
    expect(recusada[0].reason.getResponse()).toMatchObject({ code: 'PRECO_MUDOU', details: [{ prato: id.exec, lugar: 'ifood', agora: para }] });
    expect([(await precos(id.exec)).ifood, await quantas(t)]).toEqual([para / 100, 1]);
  });

  it('dois "mudar 3" do mesmo toque valem um; o mesmo toque com outra lista é recusado', async () => {
    const { t, id, u } = await loja();
    const mudancas: Gravacao[] = [
      { prato: id.exec, lugar: 'ifood', de: 3690, para: 4090 }, { prato: id.batata, lugar: 'balcao', de: 2200, para: 2350 }, { prato: id.batata, lugar: 'ifood', de: 2200, para: 2350 },
      { prato: id.refri, lugar: '99food', de: 790, para: 850 },
    ];
    expect(await recusado(s.preco.mudar(u, null, corpo(mudancas, { frase: 'mudar 4' })))).toMatchObject({ status: 400, code: 'FRASE_ERRADA', message: 'Para mudar os 3 pratos, escreva: mudar 3.' });
    expect((await recusado(s.preco.mudar(u, null, corpo(mudancas)))).code).toBe('FRASE_ERRADA');
    const d = corpo(mudancas, { frase: ' Mudar  3 ' });
    const [um, outro] = await b.comTudoNaFila(b.vezDaEmpresa(t), 2, () => [s.preco.mudar(u, null, d), s.preco.mudar(u, null, d)]);
    expect([um.status, outro.status, (um as any).value.id]).toEqual(['fulfilled', 'fulfilled', (outro as any).value.id]);
    // Repetir depois, sem o PIN, devolve a mesma: o toque que não teve resposta não muda de novo.
    expect((await s.preco.mudar(u, null, { ...d, pin: undefined, mudancas: [...mudancas].reverse() })).id).toBe((um as any).value.id);
    expect([await quantas(t), (await b.trilha(t, 'mudou_preco_do_canal')).filter((l) => l.detalhe.origem).length]).toEqual([1, 4]);
    expect(await recusado(s.preco.mudar(u, null, { ...d, mudancas: mudancas.slice(0, 2) }))).toMatchObject({ status: 409, code: 'CHAVE_USADA' });
  });

  it('vários é tudo ou nada: o que não cabe recusa a lista inteira, pelo nome, e nenhum preço muda', async () => {
    const { casa, t, id, u } = await loja();
    const comVariacao = await casa.prato({ nome: 'Açaí', ficha: await casa.ficha('Açaí', [{ nome: 'Açaí', custo: 5 }]), venda: 20 });
    const variacao = await inserir(b.q, 'produto_variacao', { tenant_id: t, produto_id: comVariacao, nome: '500 ml', preco_venda: 25 });
    const naPromocao = await casa.prato({ nome: 'Nhoque', ficha: await casa.ficha('Nhoque', [{ nome: 'Nhoque', custo: 9 }]), venda: 40, mais: { preco_promocional: 35 } });
    const bom = { prato: id.exec, lugar: 'ifood', de: 3690, para: 4090 };
    const casos: [Record<string, unknown>, string, RegExp][] = [
      [{ prato: `${comVariacao}:${variacao}`, lugar: 'balcao', de: 2500, para: 2600 }, 'PRECO_DA_VARIACAO', /^Açaí, 500 ml: o preço de cada variação se muda em Cadastros › Cardápio\.$/],
      [{ prato: id.escond, lugar: '99food', de: null, para: 3000 }, 'LUGAR_SEM_PRECO', /^Escondidinho não está na 99 agora/],
      [{ prato: naPromocao, lugar: 'balcao', de: 4000, para: 3400 }, 'PROMOCAO', /^Nhoque: /],
      [{ prato: randomUUID(), lugar: 'balcao', de: 4000, para: 3400 }, 'PRATO_NAO_ENCONTRADO', /não está mais na lista/],
      [{ prato: id.suco, lugar: 'balcao', de: 1200, para: null }, 'PRECO_EM_BRANCO', /^Suco de laranja: diga o preço no salão\.$/],
      [{ prato: id.suco, lugar: 'balcao', de: 1200, para: 0 }, 'CORPO_INVALIDO', /maior que zero/],
      [{ prato: id.suco, lugar: 'balcao', de: 1200, para: 13.5 }, 'CORPO_INVALIDO', /em centavos/],
      [{ prato: id.suco, lugar: 'totem', de: 1200, para: 1300 }, 'CORPO_INVALIDO', /^lugar: /],
      [{ prato: id.suco, lugar: 'balcao', de: 1200, para: 1300, custo: 1 }, 'CORPO_INVALIDO', /custo/],
      [bom, 'CORPO_INVALIDO', /um preço só para cada prato em cada lugar/],
    ];
    for (const [ruim, code, texto] of casos) {
      const r = await recusado(s.preco.mudar(u, null, corpo([bom, ruim] as Gravacao[], { frase: 'mudar 2' })));
      expect([r.code, texto.test(r.message) ? 'texto certo' : r.message]).toEqual([code, 'texto certo']);
    }
    expect([(await precos(id.exec)).ifood, (await precos(id.suco)).balcao, await quantas(t)]).toEqual([36.9, 12, 0]);
    // O cardápio em promoção: o preço muda, e a prévia diz que o cliente segue pagando o da promoção.
    const doNhoque = (await s.preco.previa(u, null, { mudancas: [{ prato: naPromocao, lugar: 'cardapio', para: 4500 }] })).pratos[0];
    expect([doNhoque.naPromocao, doNhoque.efeitos, doNhoque.volta]).toEqual([true, [], 0]);
  });

  it('mudar 3 ou 60 preços custa as mesmas idas ao banco, da conferência à trilha, e cada preço tem a sua linha nela', async () => {
    const casa = await b.novaEmpresa();
    const u = await casa.pessoa('Presidente', 'presidente', { pin: true });
    const pratos: string[] = [];
    for (let i = 0; i < 63; i++) pratos.push(await casa.prato({ nome: `Prato ${i}`, venda: 20 }));
    const idas: string[] = [];
    const db = drizzle(b.pool, { schema, logger: { logQuery: (texto: string) => void idas.push(texto) } }) as any;
    const contado = servicosDo({ ...b, db, auditoria: new AuditoriaService(db) });
    const mudar = async (quais: string[]): Promise<number> => {
      idas.length = 0;
      await contado.preco.mudar(u, null, corpo(quais.map((prato) => ({ prato, lugar: 'balcao', de: 2000, para: 2100 })), { frase: `mudar ${quais.length}` }));
      return idas.length;
    };
    const com3 = await mudar(pratos.slice(0, 3));
    expect(await mudar(pratos.slice(3))).toBe(com3);
    expect((await b.trilha(casa.t, 'mudou_preco_do_canal')).map((l) => l.entidade_id).sort()).toEqual([...pratos].sort());
    expect((await b.auditoria.verificarCadeia(casa.t)).quebras).toEqual([]);
  });

  it('cada aplicativo dá o resultado dele: o que recusa aparece com o motivo, e os outros valem', async () => {
    const { t, loja: l1, id, u } = await loja();
    await b.q("update produto set codigo = null where id = $1", [id.suco]);
    const integracao = await inserir(b.q, 'integracao', { tenant_id: t, unidade_id: l1, canal: '99food', ativo: true, config: {} });
    // Com outra spec no mesmo banco, o gatilho do `produto` já marcou o alvo: a linha daqui fica no lugar da dele.
    const envio = async (ref: string, situacao: string, resultado: string | null, resposta: unknown = null, mais: Record<string, unknown> = {}) => {
      await b.q("delete from orzuni_envio where unidade_id = $1 and tipo = 'preco_item' and ref_id = $2", [l1, ref]);
      return inserir(b.q, 'orzuni_envio', { tenant_id: t, unidade_id: l1, tipo: 'preco_item', ref_id: ref, situacao, resultado, resposta, ...mais });
    };
    // O envio de antes desta mudança não é dela.
    await envio(id.pudim, 'feito', 'aplicado', null, { marcado_em: '2026-01-01T12:00:00Z' });
    const mudancas = (['exec', 'parmeg', 'batata', 'suco', 'pudim'] as const).map((p): Gravacao => ({ prato: id[p], lugar: 'ifood', de: { exec: 3690, parmeg: 4690, batata: 2200, suco: 1300, pudim: 1500 }[p], para: 5000 }));
    const { id: mudanca } = await s.preco.mudar(u, null, corpo([...mudancas, { prato: id.exec, lugar: '99food', de: 3690, para: 5000 }, { prato: id.batata, lugar: '99food', de: 2200, para: 5000 }], { frase: 'mudar 5' }));
    await envio(id.exec, 'feito', 'aplicado', { antes: 36.9, depois: 50 });
    await envio(id.parmeg, 'feito', 'recusado', { frase: 'O item está em revisão no iFood.' });
    await envio(id.batata, 'pendente', null);
    await b.q('delete from food99_envio where integracao_id = $1', [integracao]);
    await inserir(b.q, 'food99_envio', { tenant_id: t, integracao_id: integracao, tipo: 'preco_item', ref_id: id.exec, situacao: 'feito', resultado: 'nao_encontrado' });

    const naTela = async () => Object.fromEntries((await s.preco.ver(u, mudanca)).precos.map((p) => [`${p.nome} ${p.lugar}`, p.aplicativo && [p.aplicativo.como, p.aplicativo.frase]]));
    expect(await naTela()).toEqual({
      'Executivo de carne ifood': ['foi', null],
      'Executivo de carne 99food': ['nao_foi', 'A 99 não tem um item com o código deste produto.'],
      'Filé à parmegiana ifood': ['nao_foi', 'O item está em revisão no iFood.'],
      'Batata frita grande ifood': ['indo', null],
      'Batata frita grande 99food': ['so_no_regem', 'A 99 não está ligada a nenhuma loja daqui: o preço fica só no Regem.'],
      'Suco de laranja ifood': ['so_no_regem', 'O produto está sem o código PDV: o preço fica só no Regem.'],
      'Pudim da casa ifood': ['so_no_regem', 'O iFood não está ligado a nenhuma loja daqui: o preço fica só no Regem.'],
    });
    // Nos cinco o preço mudou no Regem, e a prévia já dizia qual não chega ao aplicativo.
    expect(await Promise.all(mudancas.map(async (m) => (await precos(m.prato)).ifood))).toEqual([50, 50, 50, 50, 50]);
    expect((await s.preco.previa(u, null, { mudancas: [{ prato: id.suco, lugar: 'ifood', para: 5100 }] })).pratos[0].soNoRegem).toEqual(['ifood']);
    // O preço que mudou de novo: o que o iFood disser agora é do novo.
    await b.q('update produto set preco_ifood = 51 where id = $1', [id.parmeg]);
    expect((await naTela())['Filé à parmegiana ifood']).toEqual(['mudou_depois', 'O preço mudou de novo depois.']);
  });

  it('a volta devolve o preço de cada lugar, também o que estava em branco, uma vez só; o que mudou depois fica como está', async () => {
    const { t, id, u } = await loja();
    await b.q('update produto set preco_cardapio = 21 where id = $1', [id.batata]);
    const mudancas: Gravacao[] = [
      { prato: id.exec, lugar: 'balcao', de: 3490, para: 3700 }, { prato: id.exec, lugar: 'cardapio', de: null, para: 3800 }, { prato: id.exec, lugar: 'ifood', de: 3690, para: 4090 },
      { prato: id.batata, lugar: 'cardapio', de: 2100, para: 2300 }, { prato: id.batata, lugar: '99food', de: 2200, para: 2400 }, { prato: id.refri, lugar: 'balcao', de: 750, para: 800 },
    ];
    const { id: mudanca } = await s.preco.mudar(u, null, corpo(mudancas, { frase: 'mudar 3' }));
    await b.q('update produto set preco_99 = 25 where id = $1', [id.batata]);

    const previa = await s.preco.previaDaVolta(u, null, mudanca, {});
    expect(previa).toMatchObject({ quantos: 3, frase: 'voltar 3', quem: 'Presidente' });
    expect(previa.ficam).toEqual([expect.objectContaining({ nome: 'Batata frita grande', lugar: '99food', volta: 'mudou_depois', porque: 'O preço mudou de novo depois.' })]);
    const doExec = previa.pratos.find((p) => p.prato === id.exec)!;
    expect(doExec.gravar).toEqual([{ prato: id.exec, lugar: 'balcao', de: 3700, para: 3490 }, { prato: id.exec, lugar: 'cardapio', de: 3800, para: null }, { prato: id.exec, lugar: 'ifood', de: 4090, para: 3690 }]);
    expect(doExec.efeitos.map((e) => [e.lugar, e.de, e.para])).toEqual([['balcao', 3700, 3490], ['cardapio', 3800, 3490], ['ifood', 4090, 3690]]);

    // Um deles primeiro, sozinho; o PIN errado conta à parte do de mudar.
    const soOExec = corpo(doExec.gravar);
    expect(await recusado(s.preco.voltar(u, null, mudanca, { ...soOExec, pin: PIN_ERRADO }))).toMatchObject({ code: 'PIN_ERRADO', details: { restam: 4 } });
    const volta = await s.preco.voltar(u, null, mudanca, soOExec);
    expect(volta).toMatchObject({ voltaDe: mudanca, podemVoltar: 0 });
    expect(volta.precos.map((p) => p.volta)).toEqual(['e_volta', 'e_volta', 'e_volta']);
    expect(await precos(id.exec)).toEqual({ balcao: 34.9, cardapio: null, ifood: 36.9, n99: 36.9 });
    expect((await s.preco.voltar(u, null, mudanca, soOExec)).id).toBe(volta.id);

    // Depois, o resto: o que já voltou não volta de novo.
    expect(await recusado(s.preco.voltar(u, null, mudanca, corpo(doExec.gravar)))).toMatchObject({
      status: 409, code: 'VOLTA_MUDOU', details: expect.arrayContaining([{ prato: id.exec, nome: 'Executivo de carne', lugar: 'ifood', agora: 3690, porque: 'Já voltou ao preço de antes.' }]),
    });
    const resto = await s.preco.previaDaVolta(u, null, mudanca, {});
    expect([resto.quantos, resto.ficam.length]).toEqual([2, 4]);
    const [uma, outra] = await b.comTudoNaFila(b.vezDaEmpresa(t), 2, () => [1, 2].map(() => s.preco.voltar(u, null, mudanca, corpo(resto.pratos.flatMap((p) => p.gravar), { frase: 'voltar 2' }))));
    expect([uma.status, outra.status].sort()).toEqual(['fulfilled', 'rejected']);
    expect([await precos(id.batata), (await precos(id.refri)).balcao]).toEqual([{ balcao: 22, cardapio: 21, ifood: 22, n99: 25 }, 7.5]);
    expect((await s.preco.listar(u, {})).mudancas.map((m) => [m.voltaDe, m.podemVoltar])).toEqual([[mudanca, 0], [mudanca, 0], [null, 0]]);
  });

  it('passados os 30 dias não volta mais; o prato fora da tela volta só com o preço; e o que a promoção de hoje não deixa fica', async () => {
    const { id, u } = await loja();
    const { id: mudanca } = await s.preco.mudar(u, null, corpo([{ prato: id.exec, lugar: 'balcao', de: 3490, para: 3900 }, { prato: id.suco, lugar: 'balcao', de: 1200, para: 1400 }], { frase: 'mudar 2' }));
    await b.q('update produto set ativo = false where id = $1', [id.exec]);
    await b.q('update produto set preco_promocional = 13 where id = $1', [id.suco]);
    const previa = await s.preco.previaDaVolta(u, null, mudanca, {});
    expect(previa.pratos).toEqual([expect.objectContaining({ prato: id.exec, volta: null, efeitos: ['balcao', 'cardapio'].map((lugar) => ({ lugar, de: 3900, para: 3490, antes: null, depois: null, volta: null })) })]);
    expect(previa.ficam.map((p) => [p.nome, p.volta])).toEqual([['Suco de laranja', 'promocao']]);

    await b.q("update lucro_mudanca set feita_em = feita_em - interval '30 days' where id = $1", [mudanca]);
    expect((await s.preco.previaDaVolta(u, null, mudanca, {})).quantos).toBe(1);
    await b.q("update lucro_mudanca set feita_em = feita_em - interval '1 day' where id = $1", [mudanca]);
    expect(await s.preco.previaDaVolta(u, null, mudanca, {})).toMatchObject({ quantos: 0, ficam: [{ volta: 'prazo' }, { volta: 'prazo' }] });
    expect(await s.preco.listar(u, {})).toEqual({ mudancas: [], haMais: false });
  });

  it('a lista vem do mais novo ao mais antigo, em partes', async () => {
    const { t, id, u } = await loja();
    await b.q(
      `with m as (insert into lucro_mudanca (tenant_id, chave, feita_em) select $1, gen_random_uuid(), now() - n * interval '1 hour' from generate_series(1, 25) n returning id, tenant_id)
       insert into lucro_mudanca_item (mudanca_id, tenant_id, produto_id, lugar, de_centavos, para_centavos) select id, tenant_id, $2, 'ifood', 3500, 3690 from m`, [t, id.exec]);
    const primeira = await s.preco.listar(u, {});
    const segunda = await s.preco.listar(u, { antes: primeira.mudancas[19].id });
    expect([primeira.mudancas.length, primeira.haMais, segunda.mudancas.length, segunda.haMais]).toEqual([20, true, 5, false]);
    const todas = [...primeira.mudancas, ...segunda.mudancas];
    expect(new Set(todas.map((m) => m.id)).size).toBe(25);
    expect(todas.map((m) => m.em)).toEqual([...todas.map((m) => m.em)].sort().reverse());
  });

  it('outra empresa não vê nem muda; o gerente não muda preço, nem com o ajuste ligado; e, desligada, nada responde', async () => {
    const [minha, dela] = [await loja(), await loja()];
    const { id: mudanca } = await s.preco.mudar(minha.u, null, corpo([{ prato: minha.id.exec, lugar: 'ifood', de: 3690, para: 4090 }]));
    const doOutro = [{ prato: minha.id.exec, lugar: 'ifood' as const, de: 4090, para: 5000 }];
    expect((await recusado(s.preco.ver(dela.u, mudanca))).code).toBe('MUDANCA_NAO_ENCONTRADA');
    expect((await recusado(s.preco.previaDaVolta(dela.u, null, mudanca, {}))).code).toBe('MUDANCA_NAO_ENCONTRADA');
    expect((await recusado(s.preco.voltar(dela.u, null, mudanca, corpo([{ ...doOutro[0], para: 3690 }])))).code).toBe('MUDANCA_NAO_ENCONTRADA');
    expect((await recusado(s.preco.previa(dela.u, null, { mudancas: doOutro.map(({ de: _de, ...m }) => m) }))).code).toBe('PRATO_NAO_ENCONTRADO');
    expect((await recusado(s.preco.mudar(dela.u, null, corpo(doOutro)))).code).toBe('PRATO_NAO_ENCONTRADO');
    expect((await s.preco.listar(dela.u, {})).mudancas).toEqual([]);

    await s.ajustes.salvar(minha.u, { gerenteVe: true });
    const portas = (u: AuthUser) => [
      () => s.preco.previa(u, null, { mudancas: [] }), () => s.preco.mudar(u, null, corpo(doOutro)), () => s.preco.previaDaVolta(u, null, mudanca, {}),
      () => s.preco.voltar(u, null, mudanca, corpo(doOutro)), () => s.preco.listar(u, {}), () => s.preco.ver(u, mudanca), () => s.ajustes.ler(u), () => s.ajustes.salvar(u, { gerenteVe: false }),
    ];
    for (const porta of portas(minha.gerente)) expect(await recusado(porta())).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
    process.env.LUCRO_DO_PRATO = '0';
    try {
      for (const porta of [...portas(minha.u), () => s.pin.pagina(minha.u)]) expect(await recusado(porta())).toMatchObject({ status: 409, code: 'LUCRO_DESLIGADO' });
    } finally {
      process.env.LUCRO_DO_PRATO = '1';
    }
    expect((await precos(minha.id.exec)).ifood).toBe(40.9);
  });

  it('os ajustes: os de fábrica, só o que veio muda, e a trilha guarda o antes e o depois', async () => {
    const { t, u } = await loja();
    const fabrica = {
      avisarPrejuizo: true, limiteCusto: 10, mostrarTipos: true, inflacao: 'cidade', gerenteVe: false, conferirVales: true, reclamarDesde: 2000, avisarAntecipacao: true, consumoAcima: 20, aguaSemanal: false,
      somarQuedas: true,
    };
    const lidos = await s.ajustes.ler(u);
    expect([lidos.valores, lidos.deFabrica]).toEqual([fabrica, fabrica]);
    expect(lidos.regioes).toHaveLength(16);
    expect((await s.ajustes.salvar(u, { limiteCusto: 15, inflacao: '3301' })).valores).toEqual({ ...fabrica, limiteCusto: 15, inflacao: '3301' });
    expect((await s.ajustes.salvar(u, { gerenteVe: true, limiteCusto: 15 })).valores).toEqual({ ...fabrica, limiteCusto: 15, inflacao: '3301', gerenteVe: true });
    expect((await b.trilha(t, 'mudou_ajustes_do_lucro')).map((l) => l.detalhe)).toEqual([
      { de: { limiteCusto: 10, inflacao: 'cidade' }, para: { limiteCusto: 15, inflacao: '3301' } }, { de: { gerenteVe: false }, para: { gerenteVe: true } },
    ]);
    for (const ruim of [{ limiteCusto: 7 }, { inflacao: '9999' }, { gerenteVe: 'sim' }, { outro: 1 }, {}]) expect((await recusado(s.ajustes.salvar(u, ruim))).code).toBe('CORPO_INVALIDO');
  });
});
