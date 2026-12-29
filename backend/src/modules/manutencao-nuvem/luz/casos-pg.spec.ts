import { randomUUID } from 'node:crypto';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { abrirANuvem, ms, type NuvemDeTeste, recusa, semDinheiro } from '../manutencao-nuvem.teste-spec';
import { DO_DESENHO, PROTOCOLO } from './caso.teste-spec';
import { FORMA_DO_PASSO } from './passos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_DO_TESTE = process.env.TEST_PG_URL;
const comBanco = URL_DO_TESTE ? describe : describe.skip;
jest.setTimeout(120_000);

// "QUEIMOU COM A LUZ", no banco de verdade e pela rota (M3; MT-8 a MT-11): o freezer da batata do protótipo, da queda até o fim, com a medida da
// cozinha, a comida do Desperdício e as fotos; quem anota e quem decide; o que quem não vê valores recebe; a outra loja e a outra empresa.
comBanco('o caso do aparelho que queimou com a luz (Postgres)', () => {
  let n: NuvemDeTeste;
  beforeAll(async () => {
    n = await abrirANuvem(URL_DO_TESTE!);
  });
  beforeEach(() => n.agora('2027-01-26 12:00'));
  afterAll(() => n?.fechar());

  const NAO_LIGA = 'Não liga mais, e o visor ficou apagado';
  /** O espaço do "R$" não quebra a linha: aqui, um espaço comum. */
  const lido = (v: unknown): any => JSON.parse(JSON.stringify(v).replace(/\u00a0/g, ' '));

  /** A manhã de 27/01 na Loja Centro: o freezer com as duas medidas, a queda que o servidor mostrou e a comida no Desperdício. */
  async function manhaSeguinte() {
    const r = await n.rede();
    const batata = await n.novoAparelho(r.marina, { nome: 'Freezer da batata', tipo: 'gelo', marcaModelo: 'Gelomax V500' });
    await n.ligar(r.marina.naCozinha);
    n.agora('2027-01-26 17:00');
    await r.rafael.naCozinha.anotar({ equipamentoId: batata, valor: '-18,4' });
    n.agora('2027-01-26 23:10');
    await r.rafael.naCozinha.anotar({ equipamentoId: batata, valor: '-6,1' });
    const queda = await n.quedaDoServidor(r.t, r.centro, ms('2027-01-26 21:32'), ms('2027-01-26 21:51'));
    const perdas: string[] = [];
    for (const [nome, kg, porKg] of DO_DESENHO.COMIDA) perdas.push(await n.perda(r.t, r.centro, { dia: '2027-01-27', nome, kg, custo: porKg / 100, foto: n.enderecoDaFoto(r.t) }));
    n.agora('2027-01-27 09:10');
    return { ...r, batata, queda, perdas };
  }
  type Manha = Awaited<ReturnType<typeof manhaSeguinte>>;
  const abrir = async (r: Manha, p = r.marina, mais: any = {}): Promise<string> => (await p.nuvem.abrirCaso({ aparelhoId: r.batata, quedaId: r.queda, oQueHouve: NAO_LIGA, guardaComida: true, ...mais })).id;
  /** O pedido feito às 09:50 do dia seguinte, com o número. */
  const pedido = { tipo: 'pedido', dia: '2027-01-27', hora: '09:50', numero: PROTOCOLO };
  const valorDe = (caso: any, rotulo: string): any => caso.juntei.find((l: any) => l.rotulo === rotulo);
  const textoDe = (caso: any, chave: string): string => caso.textos.find((t: any) => t.chave === chave).texto;

  it('do primeiro dia à resposta: cada passo diz a próxima data deles, e a tela muda com o dia', async () => {
    const r = await manhaSeguinte();
    expect(await r.marina.nuvem.casoNovo(r.batata)).toMatchObject({
      aparelho: { id: r.batata, nome: 'Freezer da batata', emUso: true, parado: false },
      loja: null,
      aberto: null,
      guardaComida: true,
      instalacao: null,
      quedas: [{ id: r.queda, texto: 'Terça, 26/01, das 21:32 às 21:51', caiuDia: '2027-01-26', caiuHora: '21:32', voltouDia: '2027-01-26', voltouHora: '21:51' }],
    });

    const id = randomUUID();
    const corpo = { id, aparelhoId: r.batata, quedaId: r.queda, oQueHouve: NAO_LIGA, guardaComida: true };
    const aberto = { id, repetido: false, texto: 'Caso aberto. Peça hoje à distribuidora. O texto está pronto.' };
    expect(await r.marina.nuvem.abrirCaso(corpo)).toEqual(aberto);
    expect(await r.marina.nuvem.abrirCaso(corpo)).toEqual({ ...aberto, repetido: true });
    expect(await recusa(r.marina.nuvem.abrirCaso({ ...corpo, oQueHouve: 'Outra coisa' }))).toMatchObject({ status: 409, code: 'CASO_JA_GRAVADO' });
    expect((await r.marina.nuvem.luz()).perguntas).toEqual([]);

    const caso = await r.rafael.nuvem.caso(id);
    expect(caso).toMatchObject({
      momento: 'pedir',
      situacao: 'Falta pedir',
      topo: { tom: 'warn', titulo: 'Peça hoje à distribuidora', texto: 'Com o pedido de hoje, ela tem até quinta, 28/01 para vir olhar. Não conserte antes.' },
      datasDeHoje: 'As datas são as de quem pede hoje.',
      conserto: { aberto: null, anota: true, aviso: { titulo: 'A vistoria ainda não aconteceu' } },
      abriu: 'Aberto por Marina L. em quarta, 27/01',
      dados: { caiuDia: '2027-01-26', caiuHora: '21:32', voltouDia: '2027-01-26', voltouHora: '21:51', mudaCaiu: false },
      pode: { anotar: true, mudar: false, decidir: false, valores: false, desfazer: null },
    });
    expect(valorDe(caso, 'A queda')).toMatchObject({ valor: 'Terça, 26/01, das 21:32 às 21:51', nota: 'Às 21:32, o servidor da loja parou de dar sinal' });
    expect(valorDe(caso, 'Antes da queda')).toMatchObject({ valor: '−18,4 °C, às 17:00', falta: false });
    expect(valorDe(caso, 'Depois')).toMatchObject({ valor: '−6,1 °C, às 23:10', falta: false });
    expect(valorDe(caso, 'Fotos')).toMatchObject({ valor: 'Nenhuma', falta: true });

    n.agora('2027-01-27 09:55');
    expect(await r.rafael.nuvem.passo(id, pedido)).toMatchObject({ repetido: false, texto: 'Guardado. Eles têm até quinta, 28/01 para vir olhar.' });
    n.agora('2027-01-28 10:00');
    expect(await r.rafael.nuvem.caso(id)).toMatchObject({
      momento: 'vistoria',
      topo: { titulo: 'Hoje é o último dia da vistoria', texto: `O pedido saiu em quarta, 27/01, às 09:50. Protocolo ${PROTOCOLO}.` },
      datasDeHoje: null,
    });
    expect((await r.rafael.nuvem.luz()).casos).toMatchObject([{ id, titulo: 'Freezer da batata', momento: 'vistoria', selo: 'Esperando a vistoria', linha: 'Eles têm até quinta, 28/01 para vir olhar', queda: 'Queda de terça, 26/01, das 21:32 às 21:51' }]);

    // Ninguém veio: a loja já pode consertar, e a resposta passa a contar do pedido.
    n.agora('2027-01-29 08:00');
    expect(await r.marina.nuvem.caso(id)).toMatchObject({ momento: 'passou', topo: { titulo: 'Ninguém veio no prazo' }, conserto: { aviso: null, anota: false } });
    expect(await r.rafael.nuvem.passo(id, { tipo: 'ninguem_veio', dia: '2027-01-28' })).toMatchObject({ texto: 'Guardado. O prazo era até quinta, 28/01. A loja já pode consertar.' });
    // Vieram depois do prazo, e não deixaram o papel: os 15 dias contam da visita.
    n.agora('2027-02-01 15:00');
    expect(await r.rafael.nuvem.passo(id, { tipo: 'vistoria', dia: '2027-02-01', como: 'sem_papel' })).toMatchObject({ texto: 'Guardado. Eles têm até terça, 16/02 para responder.' });

    // A resposta é do gerente ou do presidente. O "não" deixa reclamar, e a Ouvidoria é outra anotação.
    n.agora('2027-02-12 11:00');
    const nao = { tipo: 'resposta', dia: '2027-02-12', como: 'nao', nota: 'Disseram que não foi a rede' };
    expect(await recusa(r.rafael.nuvem.passo(id, nao))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    expect(await r.marina.nuvem.passo(id, nao)).toMatchObject({ texto: 'Guardado. Ainda dá para reclamar.' });
    expect(await r.rafael.nuvem.passo(id, { tipo: 'ouvidoria', dia: '2027-02-12', numero: 'OUV-77' })).toMatchObject({ texto: 'Guardado. Ela responde em até 10 dias úteis.' });
    const negado = await r.marina.nuvem.caso(id);
    expect(negado).toMatchObject({ momento: 'negou', topo: { titulo: 'A distribuidora disse não' } });
    expect(negado.historia.map((h: any) => [h.titulo, h.quando, h.texto])).toEqual([
      ['Reclamação na Ouvidoria', 'Sexta, 12/02', 'Número OUV-77. Anotado por Rafael S.'],
      ['Disseram não', 'Sexta, 12/02', 'Disseram que não foi a rede. Anotado por Marina L.'],
      ['Vieram olhar e não deixaram o papel', 'Segunda, 01/02', 'Anotado por Rafael S.'],
      ['Ninguém veio', 'Quinta, 28/01', 'Anotado por Rafael S.'],
      ['Pedido à distribuidora', 'Quarta, 27/01, às 09:50', `Número ${PROTOCOLO}. Anotado por Rafael S.`],
    ]);
  });

  it('o passo repetido, o de tela velha e o que não cabe; e o desfazer, do último para o primeiro', async () => {
    const r = await manhaSeguinte();
    const id = await abrir(r);
    const passoId = randomUUID();
    n.agora('2027-01-27 10:00');
    expect(await r.rafael.nuvem.passo(id, { ...pedido, id: passoId })).toMatchObject({ id: passoId, repetido: false });
    // A mesma tentativa, com a versão de antes: já foi feita. Com outro conteúdo, ou de outra pessoa, é outra coisa.
    expect(await r.rafael.nuvem.passo(id, { ...pedido, id: passoId, versao: 1 })).toMatchObject({ id: passoId, repetido: true });
    expect(await recusa(r.rafael.nuvem.passo(id, { ...pedido, id: passoId, hora: '09:51' }))).toMatchObject({ status: 409, code: 'PASSO_JA_GRAVADO' });
    expect(await recusa(r.marina.nuvem.passo(id, { ...pedido, id: passoId }))).toMatchObject({ status: 409, code: 'PASSO_JA_GRAVADO' });
    expect(await recusa(r.marina.nuvem.passo(id, { tipo: 'vistoria', dia: '2027-01-27', como: 'com_papel', versao: 1 }))).toMatchObject({ status: 409, code: 'CASO_MUDOU' });

    for (const [corpo, status, code] of [
      [pedido, 409, 'JA_ANOTADO'],
      [{ tipo: 'vistoria', dia: '2027-01-28', como: 'com_papel' }, 400, 'DIA_NO_FUTURO'],
      [{ tipo: 'vistoria', dia: '2027-01-26', como: 'com_papel' }, 400, 'ANTES_DO_PEDIDO'],
      [{ tipo: 'foto', dia: '2027-01-25', como: 'visor', fotoRef: n.enderecoDaFoto(r.t) }, 400, 'ANTES_DA_QUEDA'],
      [{ tipo: 'vistoria', dia: '2027-01-27' }, 400, 'PASSO_INVALIDO'],
      [{ tipo: 'ninguem_veio', dia: '2027-01-27', nota: 'nada' }, 400, 'PASSO_INVALIDO'],
      [{ tipo: 'entreguei_papel', dia: '2027-01-27' }, 409, 'NADA_A_ENTREGAR'],
      [{ tipo: 'vistoria', dia: '2027-02-30', como: 'com_papel' }, 400, 'DIA_INVALIDO'],
    ] as const)
      expect(await recusa(r.marina.nuvem.passo(id, corpo))).toMatchObject({ status, code });

    // O papel pedido para a conta deles; entregue, ela volta.
    await r.marina.nuvem.passo(id, { tipo: 'vistoria', dia: '2027-01-27', como: 'com_papel' });
    n.agora('2027-02-01 10:00');
    expect(await r.marina.nuvem.passo(id, { tipo: 'pediram_papel', dia: '2027-02-01', nota: 'A conta de luz' })).toMatchObject({ texto: 'Guardado. Falta entregar um papel desde segunda, 01/02.' });
    expect((await r.marina.nuvem.pede()).itens).toMatchObject([{ que: 'caso', antes: true, titulo: 'Freezer da batata: falta entregar um papel', abre: { que: 'caso', id } }]);

    const historia = async () => (await r.marina.nuvem.caso(id)).historia.map((h: any) => ({ id: h.id, titulo: h.titulo }));
    const [papel, vistoria, primeiro] = await historia();
    expect(papel.titulo).toBe('Pediram um papel');
    expect(await recusa(r.marina.nuvem.desfazerPasso(id, { passoId: primeiro.id }))).toMatchObject({ status: 409, code: 'NAO_E_O_ULTIMO' });
    // Rafael não anotou este: quem desfaz é quem anotou, o gerente ou o presidente.
    expect(await recusa(r.rafael.nuvem.desfazerPasso(id, { passoId: papel.id }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    const desfazer = { id: randomUUID(), passoId: papel.id };
    expect(await r.ana.nuvem.desfazerPasso(id, desfazer)).toMatchObject({ repetido: false, texto: expect.stringMatching(/^Desfeito\. Eles têm até .+ para responder\.$/) });
    expect(await r.ana.nuvem.desfazerPasso(id, { ...desfazer, versao: 1 })).toMatchObject({ repetido: true });
    expect(await recusa(r.ana.nuvem.desfazerPasso(id, { passoId: papel.id }))).toMatchObject({ status: 409, code: 'JA_DESFEITO' });
    expect(await recusa(r.ana.nuvem.desfazerPasso(id, { passoId: randomUUID() }))).toMatchObject({ status: 404, code: 'PASSO_NAO_ENCONTRADO' });
    await r.marina.nuvem.desfazerPasso(id, { passoId: vistoria.id });
    expect(await r.rafael.nuvem.desfazerPasso(id, { passoId: primeiro.id })).toMatchObject({ texto: 'Desfeito. Peça hoje à distribuidora. O texto está pronto.' });
    expect(await historia()).toEqual([]);
    // A história não se apaga: as linhas ficam no banco, e a trilha diz quem desfez.
    expect((await n.linhasDe(r.t)).caso_de_luz_passo).toBe(6);
    expect(n.trilha.at(-1)).toMatchObject({ naTransacao: true, acao: 'desfez_no_caso_de_luz', detalhe: { desfez: 'pedido', dia: '2027-01-27' } });
  });

  it('a comida perdida vai à parte, escolhida linha a linha, só as desta loja e destes dias; o valor é de quem vê valores', async () => {
    const r = await manhaSeguinte();
    const id = await abrir(r);
    const daOutraLoja = await n.perda(r.t, r.norte, { dia: '2027-01-27', nome: 'Batata', kg: 2, custo: 10 });
    const deAntes = await n.perda(r.t, r.centro, { dia: '2027-01-25', nome: 'Alface', kg: 2, custo: 10 });
    const semCusto = await n.perda(r.t, r.centro, { dia: '2027-01-27', nome: 'Molho da casa', kg: 1 });
    const ofertas = (await r.ana.nuvem.caso(id)).comida;
    expect(ofertas.linhas.map((l: any) => l.id)).toEqual([...r.perdas, semCusto]);
    expect(ofertas).toMatchObject({ dias: 'Do Desperdício de terça, 26/01 a quarta, 27/01', escolhidas: 0 });
    for (const errada of [daOutraLoja, deAntes, randomUUID()])
      expect(await recusa(r.marina.nuvem.mudarCaso(id, { comida: [...r.perdas, errada] }))).toMatchObject({ status: 400, code: 'PERDA_NAO_ENCONTRADA' });

    expect(await r.marina.nuvem.mudarCaso(id, { comida: r.perdas })).toEqual({ id, repetido: false, texto: 'Guardado.' });
    expect(await r.marina.nuvem.mudarCaso(id, { comida: [...r.perdas].reverse(), versao: 1 })).toMatchObject({ repetido: true });
    const daAna = lido(await r.ana.nuvem.caso(id));
    expect(daAna.comida).toMatchObject({ escolhidas: 3, total: 'R$ 612,40', semValor: null });
    expect(textoDe(daAna, 'comida')).toContain('Total: R$ 612,40');
    // O pedido do aparelho não fala da comida.
    expect(textoDe(daAna, 'pedido')).not.toMatch(/R\$|comida perdida/);
    await r.marina.nuvem.mudarCaso(id, { comida: [...r.perdas, semCusto] });
    expect(lido(await r.ana.nuvem.caso(id)).comida).toMatchObject({ escolhidas: 4, total: 'R$ 612,40', semValor: '1 item não tem o custo no estoque: o total é sem ele.' });

    // Quem não vê valores escolhe a comida e lê o texto, sem nenhum número em reais.
    for (const p of [r.marina, r.rafael]) {
      const caso = await p.nuvem.caso(id);
      semDinheiro(caso);
      expect(caso.comida.escolhidas).toBe(4);
    }
    // O que saiu do Desperdício sai também da soma; o dia que passa não tira o que já foi escolhido.
    await n.q(`update desperdicio set deleted_at = now() where id = $1`, [r.perdas[0]]);
    n.agora('2027-02-20 10:00');
    expect((await r.ana.nuvem.caso(id)).comida).toMatchObject({ escolhidas: 3, dias: 'Do Desperdício de terça, 26/01 a sexta, 29/01' });
  });

  it('as fotos: só as desta empresa, a qualquer hora, e quem mandou a errada a tira', async () => {
    const r = await manhaSeguinte();
    const outra = await n.rede();
    const id = await abrir(r);
    const foto = (de: string, como = 'visor') => ({ tipo: 'foto', dia: '2027-01-27', como, fotoRef: n.enderecoDaFoto(de) });
    expect(await recusa(r.rafael.nuvem.passo(id, foto(outra.t)))).toMatchObject({ status: 400, code: 'FOTO_INVALIDA' });
    expect(await r.rafael.nuvem.passo(id, foto(r.t))).toMatchObject({ texto: 'Foto guardada, com a hora.' });
    await r.marina.nuvem.passo(id, foto(r.t, 'etiqueta'));
    await r.rafael.nuvem.passo(id, pedido);
    const caso = await r.rafael.nuvem.caso(id);
    expect(caso.fotos).toMatchObject([
      { nome: 'Foto do visor', quando: 'Às 09:10', tira: true },
      { nome: 'Foto da etiqueta', quando: 'Às 09:10', tira: false },
    ]);
    expect(valorDe(caso, 'Fotos')).toMatchObject({ valor: '2, com a hora', nota: 'Visor e etiqueta' });
    const [visor, etiqueta] = caso.fotos;
    // Outros passos vieram depois, e a foto errada ainda sai. A de outra pessoa, não.
    expect(await recusa(r.rafael.nuvem.desfazerPasso(id, { passoId: etiqueta.id }))).toMatchObject({ status: 403, code: 'SEM_ACESSO' });
    await r.rafael.nuvem.desfazerPasso(id, { passoId: visor.id });
    expect((await r.rafael.nuvem.caso(id)).fotos.map((f: any) => f.nome)).toEqual(['Foto da etiqueta']);
    expect((await r.rafael.nuvem.caso(id)).momento).toBe('vistoria');
  });

  it('o fim: quem não vê valores diz que pagaram, e não quanto; encerrado, só entra foto, e desfazer reabre', async () => {
    const r = await manhaSeguinte();
    const id = await abrir(r);
    await r.marina.nuvem.passo(id, pedido);
    n.agora('2027-02-26 10:00');
    await r.marina.nuvem.passo(id, { tipo: 'vistoria', dia: '2027-01-28', como: 'com_papel' });
    await r.marina.nuvem.passo(id, { tipo: 'resposta', dia: '2027-02-12', como: 'sim' });
    expect(await recusa(r.marina.nuvem.passo(id, { tipo: 'pago', dia: '2027-02-26', como: 'pagaram', valorCentavos: 389_000 }))).toMatchObject({ status: 403, code: 'SEM_VALORES' });
    expect(await r.ana.nuvem.passo(id, { tipo: 'pago', dia: '2027-02-26', como: 'pagaram', valorCentavos: 389_000 })).toMatchObject({ texto: 'Guardado. O caso está encerrado.' });
    const [daAna, daMarina] = [lido(await r.ana.nuvem.caso(id)), await r.marina.nuvem.caso(id)];
    expect(daAna).toMatchObject({ momento: 'fim', topo: { titulo: 'Caso encerrado', texto: 'Pagaram, em sexta, 26/02.' }, prazos: [], naoPodem: [], pode: { anotar: false, mudar: false, decidir: false } });
    expect(daAna.historia[0]).toMatchObject({ titulo: 'Pagaram', texto: 'R$ 3.890,00. Anotado por Ana P.' });
    semDinheiro(daMarina);
    expect(await r.marina.nuvem.luz()).toMatchObject({ casos: [], encerrados: [{ id, selo: 'Encerrado', linha: 'Pagaram, em sexta, 26/02' }] });
    expect(await r.marina.nuvem.pede()).toEqual({ itens: [], mais: 0 });

    expect(await recusa(r.marina.nuvem.passo(id, { tipo: 'ouvidoria', dia: '2027-02-26' }))).toMatchObject({ status: 409, code: 'CASO_ENCERRADO' });
    expect(await recusa(r.marina.nuvem.mudarCaso(id, { oQueHouve: 'Outra coisa' }))).toMatchObject({ status: 409, code: 'CASO_ENCERRADO' });
    await r.marina.nuvem.passo(id, { tipo: 'foto', dia: '2027-02-26', como: 'papel', fotoRef: n.enderecoDaFoto(r.t) });
    // Outro caso da mesma queda, no mesmo aparelho: é este que se reabre.
    expect(await recusa(r.marina.nuvem.abrirCaso({ aparelhoId: r.batata, quedaId: r.queda, oQueHouve: NAO_LIGA, guardaComida: true }))).toMatchObject({ status: 409, code: 'CASO_ABERTO', details: { casoId: id } });
    const { desfazer } = (await r.marina.nuvem.caso(id)).pode;
    expect(desfazer.titulo).toBe('Pagaram');
    await r.marina.nuvem.desfazerPasso(id, { passoId: desfazer.passoId });
    expect((await r.marina.nuvem.caso(id)).momento).toBe('pagar');
    // Que pagaram vai à trilha; quanto, não.
    const pagaram = n.trilha.filter((l) => l.tenantId === r.t && l.acao === 'anotou_no_caso_de_luz').map((l) => l.detalhe as any);
    expect(pagaram.filter((d) => d.passo === 'pago')).toHaveLength(1);
    expect(semSorteio(pagaram)).not.toMatch(/389|3\.890|valor/i);
  });

  it('a hora informada: dois aparelhos da mesma queda, a correção que segue os dois, e a do servidor que só muda na volta', async () => {
    const r = await manhaSeguinte();
    const molhos = await n.novoAparelho(r.marina, { nome: 'Geladeira dos molhos', tipo: 'frio' });
    const hora = { caiuDia: '2027-01-20', caiuHora: '14:10' };
    const deUm = { aparelhoId: r.batata, oQueHouve: NAO_LIGA, guardaComida: true };
    for (const [corpo, code] of [
      [deUm, 'QUAL_QUEDA'],
      [{ ...deUm, quedaId: r.queda, ...hora }, 'QUAL_QUEDA'],
      [{ ...deUm, voltouDia: '2027-01-20', voltouHora: '15:00' }, 'QUAL_QUEDA'],
      [{ ...deUm, caiuDia: '2027-01-20' }, 'HORA_PELA_METADE'],
      [{ ...deUm, caiuDia: '2027-01-27', caiuHora: '09:11' }, 'HORA_NO_FUTURO'],
      [{ ...deUm, caiuDia: '2022-01-26', caiuHora: '09:00' }, 'QUEDA_ANTIGA'],
      [{ ...deUm, ...hora, voltouDia: '2027-01-20', voltouHora: '14:09' }, 'VOLTA_ANTES_DA_QUEDA'],
    ] as const)
      expect(await recusa(r.rafael.nuvem.abrirCaso(corpo))).toMatchObject({ status: 400, code });

    const doFreezer = (await r.rafael.nuvem.abrirCaso({ ...deUm, ...hora })).id;
    const daGeladeira = (await r.rafael.nuvem.abrirCaso({ ...deUm, aparelhoId: molhos, ...hora, voltouDia: '2027-01-20', voltouHora: '15:00' })).id;
    expect(await n.q(`select origem, resposta from queda_de_luz where tenant_id = $1 and origem = 'pessoa'`, [r.t])).toEqual([{ origem: 'pessoa', resposta: 'parou' }]);
    // A volta que o segundo informou vale para os dois; a hora de quem não veio do servidor se corrige, também para os dois.
    expect((await r.rafael.nuvem.caso(doFreezer)).dados).toMatchObject({ caiuHora: '14:10', voltouHora: '15:00', mudaCaiu: true });
    await r.marina.nuvem.passo(daGeladeira, { ...pedido, dia: '2027-01-21' });
    expect(await recusa(r.rafael.nuvem.mudarCaso(doFreezer, { caiuDia: '2027-01-22', caiuHora: '14:10', voltouDia: '2027-01-22', voltouHora: '15:00' }))).toMatchObject({ status: 409, code: 'PASSO_ANTES_DA_QUEDA' });
    await r.rafael.nuvem.mudarCaso(doFreezer, { caiuDia: '2027-01-20', caiuHora: '13:50' });
    expect(valorDe(await r.marina.nuvem.caso(daGeladeira), 'A queda')).toMatchObject({ valor: 'Quarta, 20/01, das 13:50 às 15:00', nota: 'A hora que a loja informou' });

    // A do servidor: a hora em que caiu é a prova, e a da volta é a do computador, que pode ter ligado depois da luz.
    const outro = await n.novoAparelho(r.marina, { nome: 'Chapa', tipo: 'outro' });
    const daChapa = await abrir(r, r.marina, { aparelhoId: outro, guardaComida: false });
    expect(await recusa(r.marina.nuvem.mudarCaso(daChapa, { caiuDia: '2027-01-26', caiuHora: '21:30' }))).toMatchObject({ status: 409, code: 'HORA_DO_SERVIDOR' });
    await r.marina.nuvem.mudarCaso(daChapa, { voltouDia: '2027-01-26', voltouHora: '21:40' });
    expect(n.trilha.at(-1)).toMatchObject({ acao: 'mudou_caso_de_luz', detalhe: { mudou: ['voltouEm'], voltouEm: { antes: '2027-01-27T00:51:00.000Z', depois: '2027-01-27T00:40:00.000Z' } } });
    expect((await r.marina.nuvem.caso(daChapa)).dados).toMatchObject({ caiuHora: '21:32', voltouHora: '21:40', mudaCaiu: false });
  });

  it('um caso por aparelho e queda: duas pessoas ao mesmo tempo, e a mesma falta de luz com a hora dita de outro jeito', async () => {
    const r = await manhaSeguinte();
    // As duas ficam na fila atrás da linha do aparelho, e passam uma de cada vez.
    const c = await n.banca.pool.connect();
    let feitas: PromiseSettledResult<any>[];
    try {
      await c.query('begin');
      await c.query('select 1 from aparelho where id = $1 for update', [r.batata]);
      const { pid } = (await c.query('select pg_backend_pid() as pid')).rows[0];
      const corpo = { aparelhoId: r.batata, quedaId: r.queda, oQueHouve: NAO_LIGA, guardaComida: true };
      const andando = Promise.allSettled([r.marina.nuvem.abrirCaso(corpo), r.rafael.nuvem.abrirCaso(corpo)]);
      for (let vez = 0; ; vez++) {
        const [{ fila }] = await n.banca.q('select count(*)::int as fila from pg_stat_activity where $1 = any(pg_blocking_pids(pid))', [pid]);
        if (fila >= 1 && vez > 8) break;
        if (vez > 400) throw new Error('ninguém ficou na fila');
        await new Promise((ok) => setTimeout(ok, 25));
      }
      await c.query('commit');
      feitas = await andando;
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    expect(feitas.map((f) => f.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await n.linhasDe(r.t)).toMatchObject({ caso_de_luz: 1, queda_de_luz: 1 });
    const [{ id }] = (await r.marina.nuvem.luz()).casos;

    expect((await r.marina.nuvem.casoNovo(r.batata)).aberto).toEqual({ id, texto: 'Já há um caso aberto deste aparelho, da queda de terça, 26/01, das 21:32 às 21:51.' });
    expect(await recusa(r.rafael.nuvem.abrirCaso({ aparelhoId: r.batata, caiuDia: '2027-01-26', caiuHora: '21:35', oQueHouve: NAO_LIGA, guardaComida: true }))).toMatchObject({ status: 409, code: 'CASO_ABERTO', details: { casoId: id } });
  });

  it('o vigia que já existe sugere a hora a quem abre o caso depois, também na loja que não ligou a pergunta', async () => {
    const r = await n.rede();
    const batata = await n.novoAparelho(r.marina, { nome: 'Freezer da batata', tipo: 'gelo' });
    const servidor = await n.servidorDa(r.t, r.centro);
    const vigia = (regra: string, loja: string | null, em: string, fechou: string | null, ultimo: string | null) =>
      n.q(
        `insert into vigia_incidente (tenant_id, unidade_id, equipamento_id, regra, chave, gravidade, publico, situacao, evidencia, primeira_em, fechado_em)
         values ($1, $2, $3, $4, $5, 'critico', 'loja', $6, $7::jsonb, $8, $9)`,
        [r.t, loja, servidor, regra, randomUUID(), fechou ? 'recuperado' : 'aberto', JSON.stringify(ultimo ? { ultimoSinalEm: new Date(ms(ultimo)).toISOString() } : {}), new Date(ms(em)), fechou && new Date(ms(fechou))],
      );
    await vigia('servidor_sem_sinal', r.centro, '2027-01-24 20:20', '2027-01-24 20:41', '2027-01-24 20:10');
    // Sem a loja na linha, vale a do servidor.
    await vigia('servidor_sem_sinal', null, '2027-01-25 23:00', null, '2027-01-25 22:50');
    await vigia('servidor_sem_sinal', r.norte, '2027-01-25 21:00', null, '2027-01-25 20:50');
    await vigia('disco_baixo', r.centro, '2027-01-25 12:00', null, '2027-01-25 12:00');
    await vigia('servidor_sem_sinal', r.centro, '2026-12-01 12:00', '2026-12-01 13:00', '2026-12-01 12:00');
    // A mesma queda, vista também pela pergunta, aparece uma vez, e com o id.
    const queda = await n.quedaDoServidor(r.t, r.centro, ms('2027-01-24 20:10'), ms('2027-01-24 20:40'));
    n.agora('2027-01-26 09:00');
    expect((await r.marina.nuvem.casoNovo(batata)).quedas).toEqual([
      { id: null, texto: 'Segunda, 25/01, às 22:50', caiuDia: '2027-01-25', caiuHora: '22:50', voltouDia: null, voltouHora: null },
      { id: queda, texto: 'Domingo, 24/01, das 20:10 às 20:40', caiuDia: '2027-01-24', caiuHora: '20:10', voltouDia: '2027-01-24', voltouHora: '20:40' },
    ]);
  });

  it('a outra loja e a outra empresa não veem nem mexem, em nenhuma rota', async () => {
    const r = await manhaSeguinte();
    const outra = await n.rede();
    const id = await abrir(r);
    const passoId = randomUUID();
    await r.marina.nuvem.passo(id, { ...pedido, id: passoId });
    const { versao } = await r.marina.nuvem.caso(id);
    const linhas = await n.linhasDe(r.t);
    const naoAchou = { status: 404, code: 'CASO_NAO_ENCONTRADO' };
    for (const p of [r.paulo, outra.ana, outra.marina]) {
      expect(await p.nuvem.luz()).toMatchObject({ casos: [], encerrados: [], perguntas: [] });
      expect(await p.nuvem.pede()).toEqual({ itens: [], mais: 0 });
      expect(await recusa(p.nuvem.casoNovo(r.batata))).toMatchObject({ status: 404 });
      expect(await recusa(p.nuvem.abrirCaso({ aparelhoId: r.batata, quedaId: r.queda, oQueHouve: 'x x', guardaComida: true }))).toMatchObject({ status: 404 });
      expect(await recusa(p.nuvem.caso(id))).toMatchObject(naoAchou);
      expect(await recusa(p.nuvem.mudarCaso(id, { versao, oQueHouve: 'Outra coisa' }))).toMatchObject(naoAchou);
      expect(await recusa(p.nuvem.passo(id, { versao, tipo: 'vistoria', dia: '2027-01-27', como: 'com_papel' }))).toMatchObject(naoAchou);
      expect(await recusa(p.nuvem.desfazerPasso(id, { versao, passoId }))).toMatchObject(naoAchou);
    }
    // O aparelho é da loja deles, e a queda, não.
    const deles = await n.novoAparelho(r.paulo, { nome: 'Freezer do Norte', tipo: 'gelo' });
    expect(await recusa(r.paulo.nuvem.abrirCaso({ aparelhoId: deles, quedaId: r.queda, oQueHouve: 'x x', guardaComida: true }))).toMatchObject({ status: 404, code: 'QUEDA_NAO_ENCONTRADA' });
    // O presidente com a outra loja escolhida no alto também não o vê; com as duas, vê com o nome da loja.
    expect(await recusa(r.ana.nuvem.caso(id, r.norte))).toMatchObject(naoAchou);
    expect(await r.ana.nuvem.caso(id)).toMatchObject({ loja: 'Loja Centro' });
    expect(await n.linhasDe(r.t)).toEqual(linhas);
  });

  it('o aparelho que mudou de loja: o caso fica na loja da queda, com o nome dele', async () => {
    const r = await manhaSeguinte();
    const id = await abrir(r);
    // Na loja nova ele é outro cadastro; o daqui fica fora de uso, com a história.
    const { id: noNorte } = await r.ana.mudarDeLoja(r.batata, { versao: await n.versaoDoAparelho(r.ana, r.batata), lojaId: r.norte });
    expect(await r.marina.nuvem.caso(id)).toMatchObject({ aparelho: { id: r.batata, nome: 'Freezer da batata' }, momento: 'pedir' });
    expect((await r.marina.nuvem.luz()).casos).toHaveLength(1);
    expect((await r.paulo.nuvem.luz()).casos).toEqual([]);
    expect(await recusa(r.paulo.nuvem.casoNovo(r.batata))).toMatchObject({ status: 404, code: 'APARELHO_NAO_ENCONTRADO' });
    expect(await r.paulo.nuvem.casoNovo(noNorte)).toMatchObject({ aparelho: { nome: 'Freezer da batata' }, aberto: null, quedas: [] });
  });

  it('as tabelas aceitam cada passo na forma dele e recusam o resto, e o passo não muda depois de gravado', async () => {
    const r = await manhaSeguinte();
    const id = await abrir(r);
    const EXEMPLO: Record<string, unknown> = { hora: '09:50', numero: '77', valor_centavos: 100, nota: 'Uma nota', foto_ref: 'foto.jpg' };
    const COLUNA: Record<string, string> = { valorCentavos: 'valor_centavos', fotoRef: 'foto_ref' };
    const por = (tipo: string, colunas: Record<string, unknown>) => {
      const nomes = Object.keys(colunas);
      return n.q(
        `insert into caso_de_luz_passo (id, tenant_id, unidade_id, caso_id, tipo${nomes.map((c) => `, ${c}`).join('')}) values ($1, $2, $3, $4, $5${nomes.map((_, i) => `, $${i + 6}`).join('')})`,
        [randomUUID(), r.t, r.centro, id, tipo, ...Object.values(colunas)],
      );
    };
    for (const [tipo, forma] of Object.entries(FORMA_DO_PASSO)) {
      const com = (campos: readonly string[], como = forma.como?.[0]) =>
        Object.fromEntries([['dia', '2027-01-27'], ...campos.map((c) => [COLUNA[c] ?? c, c === 'como' ? como : EXEMPLO[COLUNA[c] ?? c]])]);
      // O que ele pede, tudo o que ele aceita e cada opção.
      await por(tipo, com(forma.pede));
      for (const como of forma.como ?? [undefined]) await por(tipo, com(forma.aceita, como));
      // Sem o dia, sem o que ele pede, com o que ele não leva ou com uma opção que não existe.
      const { dia: _, ...semDia } = com(forma.pede);
      await expect(por(tipo, semDia)).rejects.toThrow('ck_caso_de_luz_passo');
      for (const falta of forma.pede) await expect(por(tipo, com(forma.pede.filter((c) => c !== falta)))).rejects.toThrow('ck_caso_de_luz_passo');
      for (const demais of ['hora', 'numero', 'valorCentavos', 'nota', 'fotoRef'].filter((c) => !(forma.aceita as readonly string[]).includes(c)))
        await expect(por(tipo, com([...forma.pede, demais]))).rejects.toThrow('ck_caso_de_luz_passo');
      if (forma.como) await expect(por(tipo, com(forma.pede, 'inventado'))).rejects.toThrow('ck_caso_de_luz_passo');
    }
    await expect(n.q(`update caso_de_luz_passo set dia = '2027-01-01' where caso_id = $1`, [id])).rejects.toThrow('o histórico não muda depois de gravado');
    // O aparelho e a queda, um caso só; e a queda do servidor, uma por servidor e instante.
    await expect(n.q(`insert into caso_de_luz (id, tenant_id, unidade_id, queda_id, aparelho_id, o_que_houve, guarda_comida) select $1, tenant_id, unidade_id, queda_id, aparelho_id, 'x', true from caso_de_luz where id = $2`, [randomUUID(), id])).rejects.toMatchObject({ code: '23505' });
    const servidor = await n.servidorDa(r.t, r.centro);
    await n.quedaDoServidor(r.t, r.centro, ms('2027-01-25 20:00'), null, servidor);
    await expect(n.quedaDoServidor(r.t, r.centro, ms('2027-01-25 20:00'), null, servidor)).rejects.toMatchObject({ code: '23505' });
    await expect(n.quedaDoServidor(r.t, r.centro, ms('2027-01-25 21:00'), ms('2027-01-25 20:59'), servidor)).rejects.toMatchObject({ code: '23514' });
  });
});
