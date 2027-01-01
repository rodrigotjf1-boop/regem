// O QUE O SERVIDOR RESPONDE NO CAIXA, para o roteiro de tela (`frontend/roteiros/caixa-conferido.mjs`) e para o `check:caixa-conferido`: os casos do
// desenho (`mockups/regem-camera-e-foto.html`) refeitos venda por venda no banco, o que o presidente anota, o antes de ligar e uma loja com nomes e
// valores compridos. Cada chamada fica em `caixa-conferido-respostas.json`; em toda rodada esta spec confere que os campos guardados continuam os de
// agora (V47, ERR-1919). Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL.
//
// O relógio do Regem termina em 12/07/2027, 10:00, e o roteiro para o do navegador no mesmo instante.
import { randomUUID } from 'node:crypto';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { recusaPelaPorta as recusa } from '../regras-do-salao/banco-do-salao.teste-spec';
import { AGORA, BancoDaFoto, SO_O_RELOGIO, URL_PG, type LojaDoTeste, type QuemMexe } from './banco-da-foto.teste-spec';
import { naLoja, OCaixa, RELATORIO, type TurnoDoTeste } from './o-caixa.teste-spec';
import { doPrototipoDaFoto } from './prototipo-da-foto.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('caixa-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const D = doPrototipoDaFoto();
/** O desconto ficou fora desta fase: a loja não registra por que deu. */
const CASOS = D.casos.filter((c) => c.t !== 'desconto');
const hora = (h: string, mais: number): string => {
  const m = Number(h.slice(0, 2)) * 60 + Number(h.slice(3)) + mais;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

descrever('as respostas que o roteiro do caixa usa (Postgres)', () => {
  const banco = new BancoDaFoto();
  const tela = new OCaixa(banco);
  const { T } = banco;
  const antes = process.env.CAIXA_CONFERIDO;
  const guardar = URL_PG ? respostasDoRoteiro('caixa-conferido-respostas.json') : () => undefined;
  let quem: QuemMexe;
  const caixas = new Map<string, string>();

  beforeAll(async () => {
    await banco.montar();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: AGORA });
  });
  afterAll(async () => {
    jest.useRealTimers();
    if (antes === undefined) delete process.env.CAIXA_CONFERIDO;
    else process.env.CAIXA_CONFERIDO = antes;
    await banco.desmontar();
  });
  beforeEach(async () => {
    process.env.CAIXA_CONFERIDO = '1';
    await banco.limpar();
    tela.limpar();
    caixas.clear();
    quem = await banco.quemMexe();
    tela.noCaixa = quem.cozinheira.colaboradorId;
  });
  const p = () => quem.presidente;

  const caixaDe = async (loja: LojaDoTeste, nome: string): Promise<string> => {
    const chave = `${loja.id} ${nome}`;
    if (!caixas.has(chave)) caixas.set(chave, await tela.terminal(loja, nome));
    return caixas.get(chave)!;
  };
  /** Um caso do desenho, refeito como a loja o teria vivido: a história daquele caixa, e cada linha com o que a explica. */
  const viver = async (c: any): Promise<TurnoDoTeste> => {
    const loja = c.lj === 'c' ? banco.centro : banco.norte;
    const turno = await tela.turno(loja, await caixaDe(loja, c.cx), c.d);
    if (c.t === 'sangria') {
      for (const [h, , centavos] of c.L) await tela.sangria(turno, h, centavos / 100);
      return turno;
    }
    await tela.historia(turno, c.comum);
    const parada = c.L.find((x: any) => x[3]?.parou)?.[3].parou;
    if (parada) await tela.impressoraParou(loja, c.d, parada[0], parada[1]);
    for (const [i, [h, numero, centavos, e]] of c.L.entries()) {
      const itens = [{ nome: `Prato do pedido ${numero}`, preco: centavos / 100 }];
      if (e?.mesa) {
        // O item que saiu de uma comanda e entrou na da mesa.
        const daMesa = await tela.venda(turno, '19:30', { itens: ['Entrada'], numero: 20 + i, mesa: String(e.mesa) });
        const de = await tela.venda(turno, '20:00', { itens: [...itens, 'Água'], numero });
        await tela.tira(de, itens[0].nome, turno, h);
        await tela.poe(daMesa, itens[0], turno, hora(h, 3));
        continue;
      }
      await tela.semMotivo(turno, h, { itens, numero });
      if (e?.igual) await tela.venda(turno, e.h, { itens, numero: e.igual });
      if (e?.parou) await tela.venda(turno, hora(e.parou[1], 1 + i), { itens, numero: numero + 100 });
    }
    return turno;
  };
  const doDesenho = (id: string) => CASOS.find((c) => c.id === id)!;
  const aberto = async (turno: TurnoDoTeste, tipo: 'cancela' | 'sangria' = 'cancela'): Promise<any> => tela.caso(p(), (await tela.doTurno(turno, tipo)).id);
  /** As duas partes prontas, com nove pessoas na equipe. */
  const tudoPronto = async (leram = 9): Promise<string> => {
    const aviso = await tela.documento('A conferência do caixa');
    const equipe = tela.aEquipe(quem).map((u) => u.colaboradorId as string);
    for (let i = equipe.length; i < 9; i++) equipe.push(await banco.pessoa(T, `Pessoa ${i}`, i % 2 ? banco.norte : banco.centro));
    for (const c of equipe.slice(0, leram)) await tela.leu(c, aviso);
    return aviso;
  };

  it('a loja do desenho: os casos, o que o caixa explica, o que você disse e os 30 dias', async () => {
    await tela.ligada({ ciencia_documento_id: await tudoPronto() });
    await tela.tipoDeSangria();
    const semcam = await viver(doDesenho('semcam'));
    tela.em(naLoja('2027-07-03', '09:00'));
    await tela.volta();
    tela.em(naLoja('2027-07-05', '11:25'));
    await tela.conversa(p(), await aberto(semcam), 'acompanha', { texto: doDesenho('semcam').conversa[1] });
    const impressora = await viver(doDesenho('impressora'));
    tela.em(naLoja('2027-07-07', '09:00'));
    await tela.volta();
    const sangria = await viver(doDesenho('sangria'));
    tela.em(naLoja('2027-07-09', '09:05'));
    await tela.volta();
    const daSangria = await aberto(sangria, 'sangria');
    guardar('caso · sangria', daSangria);
    await tela.explicar(p(), daSangria, [daSangria.faltam[0].id], { motivo: 'outro', texto: 'Era o pagamento do gelo.' });
    const cancela = await viver(doDesenho('cancela'));
    tela.em(naLoja('2027-07-11', '10:00'));
    await tela.volta();
    tela.em(naLoja('2027-07-12', '09:15'));
    const c = await aberto(cancela);
    await tela.explicar(p(), c, [c.faltam.find((l: any) => l.hora === '23:27').id], { motivo: 'devolveu', texto: 'A loja fez outro.' });
    tela.em(AGORA.toISOString());
    await tela.volta();

    const aba = await tela.aba(p());
    guardar('aba · presidente', aba);
    // Os números do desenho, caso a caso.
    const turnos: Record<string, TurnoDoTeste> = { cancela, sangria, impressora, semcam };
    for (const { id, t } of CASOS) {
      const conta = D.contas.casos.find((x) => x.id === id)!;
      const feito = await aberto(turnos[id], t);
      expect([id, feito.quantos, feito.situacao, feito.faltam.map((l: any) => l.hora), feito.centavos]).toEqual([id, conta.n, conta.sit, conta.falta, conta.valor]);
    }
    expect(aba.casos.map((x: any) => x.situacao)).toEqual(['olhar', 'acompanha', 'explicado', 'explicado']);
    const soma = (f: (c: any) => number): number => CASOS.reduce((n, x) => n + f(x), 0);
    expect(aba.trinta).toEqual({
      turnos: CASOS.length, registros: soma((x) => x.L.length), caixa: soma((x) => x.L.filter((l: any) => l[3] && !l[3].voce).length), voce: soma((x) => x.L.filter((l: any) => l[3]?.voce).length),
      acompanhando: soma((x) => (x.conversa ? x.L.filter((l: any) => !l[3]).length : 0)), olhar: soma((x) => (x.conversa ? 0 : x.L.filter((l: any) => !l[3]).length)),
    });
    const olhar = await aberto(cancela);
    guardar('caso · falta olhar', olhar);
    guardar('caso · acompanhando', await aberto(semcam));
    guardar('caso · o caixa explica', await aberto(impressora));
    guardar('caso · sangria explicada', await aberto(sangria, 'sangria'));
    guardar('ajustes · ligado', await tela.ajustes(p()));

    guardar('feito · explicado', await tela.explicar(p(), olhar, [olhar.faltam[0].id], { motivo: 'desistiu' }));
    guardar('recusa · caso fechado', await recusa(async () => tela.conversa(p(), await aberto(cancela), 'explicado')));
    guardar('aba · depois de explicar', await tela.aba(p()));
    const ligado = await tela.ajustes(p());
    guardar('ajustes · de seis em diante', await tela.porta.mudarAjustes(p(), { versao: ligado.versao, aPartirDe: 6 }));
    guardar('ajustes · desligado', await tela.porta.mudarAjustes(p(), { versao: ligado.versao + 1, ligado: false }));
    guardar('aba · desligada, com casos', await tela.aba(p()));
  });

  it('um caso com quatro para olhar: uma linha explicada, a tela velha, e as duas respostas de "Falei com a equipe"', async () => {
    await tela.ligada({ ciencia_documento_id: await tudoPronto() });
    const turno = await tela.turno(banco.centro, await caixaDe(banco.centro, 'Caixa 2'), '2027-07-10');
    await tela.historia(turno, [1, 1, 1, 1]);
    const de = await tela.venda(turno, '20:00', { itens: ['Burger da Casa', 'Batata'], numero: 180, mesa: 'Mesa 4' });
    await tela.tira(de, 'Batata', turno, '20:31', { antigo: true });
    for (const [i, h] of ['21:10', '21:42', '22:05'].entries()) await tela.semMotivo(turno, h, { itens: [{ nome: `Prato ${i}`, preco: 31.9 + i }], numero: 190 + i });
    await tela.volta();
    const c = await aberto(turno);
    guardar('caso · quatro para olhar', c);
    guardar('aba · quatro para olhar', await tela.aba(p()));
    const uma = await tela.explicar(p(), c, [c.faltam[1].id], { motivo: 'errado' });
    guardar('feito · uma das quatro', uma);
    guardar('aba · uma das quatro', await tela.aba(p()));
    guardar('recusa · mudou no meio', await recusa(() => tela.explicar(p(), c, [c.faltam[2].id])));
    const foto = await tela.gravados();
    guardar('feito · vou acompanhar', await tela.conversa(p(), uma, 'acompanha', { texto: 'O gerente vai olhar os próximos turnos comigo.' }));
    guardar('aba · acompanhando', await tela.aba(p()));
    // O sábado seguinte, no mesmo caixa.
    await tela.cancelamentos(await tela.turno(banco.centro, turno.terminal, '2027-07-17'), 9);
    tela.em(naLoja('2027-07-18', '10:00'));
    await tela.volta();
    const deNovo = await tela.aba(p());
    expect(deNovo.casos[0].deNovo).toBe(true);
    guardar('caso · aconteceu de novo', await tela.caso(p(), deNovo.casos[0].id));
    // De volta ao que estava, para a outra resposta.
    tela.em(AGORA.toISOString());
    await banco.q(`update caixa_caso set conversa = null, versao = $2 where id = $1`, [c.id, foto[0].versao]);
    guardar('feito · ficou explicado', await tela.conversa(p(), uma, 'explicado'));
  });

  it('antes de ligar: nada pronto, o aviso publicado, a equipe lendo, o relatório guardado e ligado', async () => {
    guardar('aba · antes de ligar', await tela.aba(p()));
    let a = await tela.ajustes(p());
    guardar('ajustes · nada pronto', a);
    guardar('recusa · falta para ligar', await recusa(async () => tela.porta.mudarAjustes(p(), { versao: a.versao, ligado: true })));
    a = await tela.porta.ciencia(p(), { id: randomUUID(), versao: a.versao, texto: a.aviso.texto });
    guardar('ajustes · aviso publicado', a);
    guardar('recusa · os ajustes mudaram', await recusa(async () => tela.porta.mudarAjustes(p(), { versao: 0, aPartirDe: 5 })));
    const equipe = tela.aEquipe(quem).map((u) => u.colaboradorId as string);
    for (let i = equipe.length; i < 9; i++) equipe.push(await banco.pessoa(T, `Pessoa ${i}`, i % 2 ? banco.norte : banco.centro));
    for (const id of equipe.slice(0, 7)) await tela.leu(id, a.documentoId);
    guardar('ajustes · sete de nove', await tela.ajustes(p()));
    guardar('aba · sete de nove', await tela.aba(p()));
    guardar('ajustes · falta uma parte', await tela.porta.impacto(p(), RELATORIO as any, {}));
    guardar('aba · falta uma parte', await tela.aba(p()));
    for (const id of equipe.slice(7)) await tela.leu(id, a.documentoId);
    a = await tela.ajustes(p());
    expect(a.faltam).toBe(0);
    guardar('ajustes · tudo pronto', a);
    guardar('aba · tudo pronto', await tela.aba(p()));
    guardar('ajustes · acabou de ligar', await tela.porta.mudarAjustes(p(), { versao: a.versao, ligado: true }));
    guardar('aba · nada fora do comum', await tela.aba(p()));
    // A loja que já tinha os documentos dela escolhe um.
    await banco.q('delete from camera_foto_ajuste where tenant_id = $1', [T]);
    await tela.documento('Regras da casa para quem fica no caixa');
    const comDocumentos = await tela.ajustes(p());
    guardar('ajustes · com documentos para escolher', comDocumentos);
    guardar('ajustes · documento escolhido', await tela.porta.ciencia(p(), { versao: comDocumentos.versao, documentoId: comDocumentos.documentos[0].id }));
  });

  it('nomes e valores compridos: o que mais aperta a tela', async () => {
    await banco.q(`update unidade set nome = $2 where id = $1`, [banco.centro.id, 'Loja da Avenida das Palmeiras, esquina com a praça da estação']);
    try {
      await tela.ligada({ ciencia_documento_id: await tudoPronto(7) });
      const turno = await tela.turno(banco.centro, await caixaDe(banco.centro, 'Caixa do balcão da entrada principal, 01'), '2027-07-10');
      await tela.historia(turno, [2, 3, 2, 3]);
      const de = await tela.venda(turno, '20:00', { itens: ['Água', { nome: 'Hambúrguer artesanal da casa com queijo, molho e batata rústica', preco: 1_234_567.89 }], numero: 98_765 });
      await tela.tira(de, 'Hambúrguer artesanal da casa com queijo, molho e batata rústica', turno, '20:15');
      for (let i = 0; i < 9; i++) await tela.semMotivo(turno, `21:${10 + i}`, { itens: [{ nome: `Prato ${i}`, preco: 1_111_111.11 }], numero: 98_770 + i });
      await tela.volta();
      const aba = await tela.aba(p());
      guardar('aba · nomes compridos', aba);
      const c = await tela.caso(p(), aba.casos[0].id);
      guardar('caso · nomes compridos', c);
      guardar(
        'feito · texto comprido',
        await tela.explicar(p(), c, c.faltam.slice(0, 4).map((l: any) => l.id), { motivo: 'outro', texto: 'A maquininha nova ficou sem sinal durante a tarde inteira, e cada venda foi lançada de novo no outro computador, na mesma hora, até o técnico trocar o aparelho por um que funcionasse.' }),
      );
    } finally {
      await banco.q(`update unidade set nome = 'Loja Centro' where id = $1`, [banco.centro.id]);
    }
  });
});
