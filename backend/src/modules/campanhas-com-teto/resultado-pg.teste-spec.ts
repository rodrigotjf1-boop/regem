import { AGORA, HOJE, naLoja, recusaDe, type BancoDasCampanhas, type QuemMexe } from './banco-das-campanhas.teste-spec';
import { NO_GOOGLE, NO_INSTAGRAM, pecas, Semente, type Pecas } from './semente-das-campanhas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS RESULTADOS no banco de verdade: as quatro mandadas do desenho no centavo, e o anúncio só de leitura.

const agora = AGORA.getTime();

export function provaDoResultado(banco: BancoDasCampanhas): void {
  const { T, T2 } = banco;
  let quem: QuemMexe;
  let s: Semente;
  let p: Pecas;

  beforeEach(async () => {
    s = new Semente(banco);
    p = pecas(banco);
    quem = await banco.quemMexe();
  });
  const tela = (u = quem.presidente, unidade: string | null = null, quando = agora): Promise<any> => p.resultados.tela(u, unidade, quando);

  describe('valeu a pena?', () => {
    it('as quatro do desenho: os pedidos a mais, o que sobrou já sem o custo, e o veredito de cada uma', async () => {
      const ids = await s.asQuatro();
      const t = await tela();
      const linha = (id: string, nome: string, lojaId: string | null, loja: string | null, dia: string, r: number, pr: number, c: number, q: number, resto: object) =>
        ({ id, de: 'proposta', nome, lojaId, loja, dia, recebeu: { pessoas: r, pediram: pr }, ficouSem: { pessoas: c, pediram: q }, contaAte: null, ...resto });
      expect(t.campanhas).toEqual([
        linha(ids.chuva.id, 'Frete grátis na chuva', banco.centro.id, 'Loja Centro', '2027-04-08', 240, 31, 27, 2, { aMais: 13, custo: 7721, sobrou: 1509, veredito: 'por_pouco', contaAte: '2027-04-15' }),
        linha(ids.pascoa.id, 'Combo da Páscoa', null, null, '2027-03-25', 310, 52, 34, 2, { aMais: 33, custo: 9973, sobrou: 30947, veredito: 'valeu' }),
        linha(ids.costela.id, 'Quarta da costela', banco.norte.id, 'Loja Norte', '2027-03-17', 180, 14, 20, 2, { aMais: 0, custo: 5791, sobrou: -5791, veredito: 'nao_vendeu' }),
        linha(ids.carnaval.id, 'Carnaval em casa', null, null, '2027-02-05', 290, 38, 32, 2, { aMais: 19, custo: 9329, sobrou: 12711, veredito: 'valeu' }),
      ]);
      // Juntas: 13 de cada 100 com a mensagem e 7 sem, e 113 pessoas sem receber já dão para decidir.
      expect([t.desde, t.veDinheiro, t.juntas]).toEqual(['2027-02-05', true, { r: 1020, p: 135, c: 113, q: 8, campanhas: 4, em100Com: 13, em100Sem: 7, daParaDecidir: true }]);
    });

    it('o gerente vê os pedidos das campanhas da loja dele e das de todas as lojas, e nada em dinheiro', async () => {
      const ids = await s.asQuatro();
      const t = await tela(quem.gerente, banco.centro.id);
      expect(t.campanhas.map((c: any) => c.id)).toEqual([ids.chuva.id, ids.pascoa.id, ids.carnaval.id]);
      expect(t.veDinheiro).toBe(false);
      for (const chave of ['custo', 'sobrou', 'anuncio']) expect(JSON.stringify(t)).not.toContain(`"${chave}"`);
      // Só com as da loja dele, menos de 100 ficaram sem receber: é só uma pista.
      expect(t.juntas).toMatchObject({ c: 93, daParaDecidir: false });
    });

    it('duas campanhas pequenas: "é só uma pista"; sem ninguém de fora, não há com o que comparar', async () => {
      await s.mandada({ nome: 'Pequena', dia: '2027-03-01', r: 20, p: 4, c: 2, q: 0, sobra: 900 });
      await s.mandada({ nome: 'Sem comparação', dia: '2027-03-02', r: 10, p: 4, c: 0, q: 0, sobra: 900 });
      await s.mandada({ nome: 'Sem a conta do prato', dia: '2027-03-03', r: 20, p: 4, c: 2, q: 0 });
      const t = await tela();
      expect(t.juntas).toMatchObject({ r: 40, c: 4, daParaDecidir: false });
      const [semConta, semLado] = t.campanhas;
      expect(semLado).toMatchObject({ ficouSem: null, aMais: null, sobrou: null, veredito: 'sem_comparacao' });
      // Sem saber quanto o prato deixa, os pedidos a mais aparecem, e o dinheiro não se inventa.
      expect(semConta).toMatchObject({ aMais: 4, sobrou: null });
    });

    it('a da aba Campanhas entra na lista, a de mais de 90 dias sai, e a de outra empresa nunca aparece', async () => {
      const antiga = await s.mandada({ nome: 'De janeiro', dia: '2027-01-10', r: 10, p: 1, c: 2, q: 0 });
      const comum = await s.mandada({ nome: 'Rodízio na quinta', dia: '2027-04-01', r: 10, p: 3, c: 2, q: 0 });
      await banco.q(`delete from campanha_proposta where id = $1`, [comum.id]);
      await s.mandada({ nome: 'Da outra empresa', dia: '2027-04-01', r: 10, p: 3, c: 2, q: 0, t: T2 });
      const t = await tela();
      expect(t.campanhas).toEqual([expect.objectContaining({ id: comum.campanha, de: 'campanha', recebeu: { pessoas: 10, pediram: 3 } })]);
      expect(t.campanhas.map((c: any) => c.id)).not.toContain(antiga.id);
    });

    it('a medida que vai para a gaveta da campanha é a mesma', async () => {
      const ids = await s.asQuatro();
      expect((await p.propostas.uma(quem.presidente, null, ids.chuva.id, agora)).medida).toMatchObject({ r: 240, p: 31, c: 27, q: 2 });
    });
  });

  describe('o anúncio pago', () => {
    it('os dois do desenho, por loja, com o que cada pedido deixa ao lado', async () => {
      await banco.comOLiame();
      await s.doLiame(banco.centro, [NO_INSTAGRAM, NO_GOOGLE]);
      const produto = await s.produto('Praça Duplo');
      const { id } = await s.mandada({ nome: 'A terça fraca', loja: banco.centro, dia: '2027-04-06', r: 5, p: 1, c: 1, q: 0, sobra: 1151 });
      await banco.q(`update campanha_proposta set produto_id = $2 where id = $1`, [id, produto]);
      const { anuncio } = await tela();
      expect(anuncio).toMatchObject({ naoLi: false, deixa: { produto: 'Praça Duplo', centavos: 1151 } });
      const porLoja = new Map(anuncio.lojas.map((l: any) => [l.id, l]));
      expect(porLoja.get(banco.centro.id)).toMatchObject({ situacao: 'recebendo', lidoEm: HOJE, velho: false });
      expect((porLoja.get(banco.centro.id) as any).anuncios).toEqual([
        expect.objectContaining({ nome: NO_INSTAGRAM.nome, porPedido: 1500, acabaEm: '2027-04-24', sobraNoFim: -24545, porDia: 2526, dias: 11 }),
        expect.objectContaining({ nome: NO_GOOGLE.nome, porPedido: 600, acabaEm: null, sobraNoFim: 6000, porDia: 2115 }),
      ]);
      expect(porLoja.get(banco.norte.id)).toMatchObject({ situacao: 'sem_liame', lidoEm: null, anuncios: [] });
    });

    it('o resumo velho diz de quando é e não promete ritmo; sem a permissão, e esperando o primeiro, a tela sabe', async () => {
      await banco.comOLiame();
      await s.doLiame(banco.centro, [NO_INSTAGRAM], { em: naLoja('2027-04-05', '06:00') });
      await s.doLiame(banco.norte, null);
      const lojas = async () => new Map<string, any>((await tela()).anuncio.lojas.map((l: any) => [l.id, l]));
      const lidas = await lojas();
      expect(lidas.get(banco.centro.id)).toMatchObject({ velho: true, lidoEm: '2027-04-05', anuncios: [expect.objectContaining({ acabaEm: null, porDia: null })] });
      expect(lidas.get(banco.norte.id)).toMatchObject({ situacao: 'esperando_primeiro' });
      await banco.q(`update integracao_token_loja set escopos = '{}' where unidade_id = $1`, [banco.norte.id]);
      expect((await lojas()).get(banco.norte.id)).toMatchObject({ situacao: 'sem_permissao' });
    });

    it('o Liame que não respondeu não derruba o resultado: a tela diz que não leu', async () => {
      await banco.comOLiame();
      await s.mandada({ nome: 'Pequena', dia: '2027-03-01', r: 20, p: 4, c: 2, q: 0, sobra: 900 });
      await banco.q(`alter table marketing_resumo rename to marketing_resumo_fora`);
      try {
        await s.doLiame(banco.centro, null);
        const t = await tela();
        expect([t.campanhas.length, t.anuncio]).toEqual([1, { naoLi: true, lojas: [], deixa: null }]);
      } finally {
        await banco.q(`alter table marketing_resumo_fora rename to marketing_resumo`);
      }
    });
  });

  it('com a chave desligada, a aba não responde', async () => {
    process.env.CAMPANHAS_COM_TETO = '0';
    try {
      await recusaDe(tela(), 'CAMPANHAS_INDISPONIVEL');
    } finally {
      process.env.CAMPANHAS_COM_TETO = '1';
    }
    expect((await tela()).campanhas).toEqual([]);
    expect(T).not.toBe(T2);
  });
}
