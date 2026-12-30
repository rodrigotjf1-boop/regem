import { randomUUID } from 'node:crypto';
import { AGORA, HOJE, naLoja, recusaDe, type BancoDasCampanhas, type QuemMexe } from './banco-das-campanhas.teste-spec';
import { oQueSeguraNaCampanha, segurarPelaLei } from './segurar-campanha';
import { BATATA_GRANDE, pecas, PRACA_DUPLO, Semente, type Pecas } from './semente-das-campanhas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PROPOSTA DA SEMANA no banco de verdade: o que o Regem acha, quem recebe, o que o gerente não vê, e o que se decide sem mandar nada.

const HORA = 60 * 60_000;
const DIA = 24 * HORA;
const agora = AGORA.getTime();

export function provaDaProposta(banco: BancoDasCampanhas): void {
  const { T, T2 } = banco;
  let quem: QuemMexe;
  let s: Semente;
  let p: Pecas;
  let duplo: string;
  let batata: { item: string; produtoId: string };

  const linhas = (campos = 'numero, motivo, situacao, nome') => banco.q(`select ${campos} from campanha_proposta where tenant_id = $1 order by numero`, [T]);
  /** Com a loja do cabeçalho, como a rota recebe: a do gerente é a dele. */
  const tela = (u = quem.presidente, unidade: string | null = u.unidadeId ?? null, quando = agora) => p.propostas.tela(u, unidade, quando);

  /** As duas da semana, como no desenho: a batata da Norte e a terça da Centro. */
  const asDuas = async () => {
    duplo = await s.produto('Praça Duplo');
    batata = await s.aBatata();
    await s.aTercaFraca();
    const daTerca = await s.gente(222);
    const receberam = await s.gente(41);
    await s.gente(23, { saiu: true });
    await s.jaRecebeu(receberam);
    const daBatata = await s.gente(178, { loja: banco.norte, produtoId: batata.produtoId, hora: '19:05' });
    const jaDaBatata = await s.gente(14, { loja: banco.norte, produtoId: batata.produtoId, hora: '19:05' });
    await s.gente(8, { loja: banco.norte, produtoId: batata.produtoId, hora: '19:05', saiu: true });
    await s.jaRecebeu(jaDaBatata);
    p = pecas(banco, { pratos: [PRACA_DUPLO(duplo), BATATA_GRANDE(batata.produtoId)] });
    return { daTerca, daBatata };
  };

  describe('a proposta da semana', () => {
    beforeAll(() => (process.env.LUCRO_DO_PRATO = '1'));
    afterAll(() => delete process.env.LUCRO_DO_PRATO);
    beforeEach(async () => {
      quem = await banco.quemMexe();
      s = new Semente(banco);
      p = pecas(banco);
      await s.modelo();
    });

    it('os números do desenho: a batata que vai sobrar e a terça fraca, com quem recebe, o custo e em quantos pedidos se pagam', async () => {
      await asDuas();
      await banco.comTeto(30000, { porSemana: 2 });
      expect(await p.montar.olhar(T, agora)).toEqual({ olhou: true, criadas: 2, falhou: false });
      const t = await tela();
      expect(t.campanhas.map((c) => [c.numero, c.sit, c.nome, c.loja, c.quando, c.quantos, c.custo])).toEqual([
        [2, 'pedir', 'A terça fraca', 'Loja Centro', { dia: '2027-04-13', hora: '17:30' }, 200, 6434], [1, 'pedir', 'Batata: vai sobrar', 'Loja Norte', { dia: '2027-04-15', hora: '18:00' }, 160, 5147],
      ]);
      expect(t.teto).toMatchObject({ centavos: 30000, saiu: 0, marcado: 0, cabe: 30000, comAsPropostas: { quantas: 2, centavos: 11581, sobra: 18419 } });
      expect(t.campanhas[0].porque.fraco).toMatchObject({ diaDaSemana: 2, media: 214000, vizinhos: 328667, queda: 35, semanas: 6 });
      expect(t.campanhas[1].porque.sobra).toEqual({ item: 'Batata', unidade: 'kg', tem: 62, usaPorDia: 6, vence: '2027-04-18', sobra: 20 });

      const terca: any = await p.propostas.uma(quem.presidente, null, t.campanhas[0].id, agora);
      expect(terca.quem).toEqual({ combinam: 286, sairam: 23, semIdade: 0, oferta: 41, naoCabem: 0, controle: 22, recebem: 200, diasEntreOfertas: 7 });
      expect(terca.conta).toEqual({
        mensagens: 6434, mes: '2027-04-01', outroMes: false, cabe: 30000, pedido: { preco: 2990, cheio: 3480, ingredientes: 1410, embalagem: 190, impostoETaxa: 239, sobra: 1151 }, desconto: 490, sePagaCom: 6,
      });
      expect(terca).toMatchObject({ mensagem: 'Terça tem Praça Duplo por R$ 29,90. É só pedir no nosso cardápio.', publico: 'Pediram', publicoDias: 90 });
      const daBatata: any = await p.propostas.uma(quem.presidente, null, t.campanhas[1].id, agora);
      expect([daBatata.quem, daBatata.conta.mensagens, daBatata.conta.sePagaCom]).toEqual([expect.objectContaining({ combinam: 200, sairam: 8, oferta: 14, controle: 18, recebem: 160 }), 5147, 4]);
    });

    it('uma por semana: a que se perde primeiro. As outras esperam a semana que vem', async () => {
      await asDuas();
      await banco.comTeto(30000);
      await p.montar.olhar(T, agora);
      expect(await linhas()).toEqual([{ numero: 1, motivo: 'sobra', situacao: 'esperando', nome: 'Batata: vai sobrar' }]);
      // No dia seguinte olha de novo, e a semana já tem a dela, mesmo dispensada.
      const [{ id }] = await linhas('id');
      await p.decidir.agoraNao(quem.presidente, null, id, { versao: 1, motivo: 'por_fora' }, agora);
      expect(await p.montar.olhar(T, agora + DIA)).toMatchObject({ olhou: true, criadas: 0 });
      // Na segunda seguinte vem a terça: a batata descansa.
      expect(await p.montar.olhar(T, agora + 7 * DIA)).toMatchObject({ criadas: 1 });
      expect((await linhas()).map((l) => [l.nome, l.situacao])).toEqual([['Batata: vai sobrar', 'dispensada'], ['A terça fraca', 'esperando']]);
    });

    it('olha uma vez por dia, também com duas voltas ao mesmo tempo; sem o teto escolhido ou com a chave desligada, nunca', async () => {
      await asDuas();
      expect(await p.montar.olhar(T, agora)).toEqual({ olhou: false, criadas: 0, falhou: false });
      await banco.comTeto(30000, { porSemana: 3 });
      const voltas = await Promise.all([p.montar.olhar(T, agora), p.montar.olhar(T, agora)]);
      expect(voltas.map((v) => v.olhou).sort()).toEqual([false, true]);
      expect(await linhas('numero')).toHaveLength(2);
      expect((await p.montar.olhar(T, agora + HORA)).olhou).toBe(false);
      process.env.CAMPANHAS_COM_TETO = '0';
      try {
        expect((await p.montar.olhar(T, agora + 2 * DIA)).olhou).toBe(false);
      } finally {
        process.env.CAMPANHAS_COM_TETO = '1';
      }
    });

    it('não deu para montar: a tela diz, nada fica pela metade, e a pessoa pode tentar de novo', async () => {
      await asDuas();
      await banco.comTeto(30000);
      p.lucro.ler.mockRejectedValueOnce(new Error('o quadro não respondeu'));
      expect(await p.montar.olhar(T, agora)).toEqual({ olhou: true, criadas: 0, falhou: true });
      expect((await tela()).olhou).toEqual({ em: agora, falhou: true });
      // Um toque em cima do outro espera um minuto; a rotina, uma hora.
      expect((await p.montar.olhar(T, agora + 10_000, true)).olhou).toBe(false);
      expect((await p.montar.olhar(T, agora + 10 * 60_000)).olhou).toBe(false);
      expect(await p.montar.olhar(T, agora + 61_000, true)).toEqual({ olhou: true, criadas: 1, falhou: false });
      expect((await tela()).olhou).toEqual({ em: agora + 61_000, falhou: false });
    });

    it('nada a propor: a venda está no costume e a batata acaba antes de vencer', async () => {
      duplo = await s.produto('Praça Duplo');
      await s.aBatata(banco.norte, { tem: 40 });
      await s.gente(60);
      p = pecas(banco, { pratos: [PRACA_DUPLO(duplo)] });
      await banco.comTeto(30000, { porSemana: 3 });
      expect(await p.montar.olhar(T, agora)).toEqual({ olhou: true, criadas: 0, falhou: false });
      expect((await tela()).campanhas).toEqual([]);
    });

    it('o insumo que ainda não se conhece não vira proposta, e pouca gente também não', async () => {
      const nova = await s.aBatata(banco.norte, { desde: 10 });
      await s.gente(40, { loja: banco.norte, produtoId: nova.produtoId });
      const poucos = await s.aBatata(banco.centro);
      await s.gente(10, { loja: banco.centro, produtoId: poucos.produtoId });
      p = pecas(banco, { pratos: [BATATA_GRANDE(nova.produtoId), BATATA_GRANDE(poucos.produtoId)] });
      await banco.comTeto(30000, { porSemana: 3 });
      expect(await p.montar.olhar(T, agora)).toMatchObject({ olhou: true, criadas: 0 });
    });

    it('a data que já vendeu mais vira proposta para as duas lojas, e o teto é o do mês dela; a que ninguém mediu, não', async () => {
      duplo = await s.produto('Combo família');
      await s.gente(60, { dia: '2026-10-10' });
      const efeito = { variacao: 0.4, vezes: 1 };
      const datas = [
        { chave: 'maes:2027', nome: 'Dia das Mães', dia: '2027-05-09', tipo: 'comemorativa', grupo: 'comemorativa', efeito },
        { chave: 'tiradentes:2027', nome: 'Tiradentes', dia: '2027-04-21', tipo: 'feriado', grupo: 'feriado', efeito: null },
        { chave: 'fraca:2027', nome: 'Data fraca', dia: '2027-04-25', tipo: 'comemorativa', grupo: 'comemorativa', efeito: { variacao: 0.05, vezes: 1 } },
      ];
      p = pecas(banco, { pratos: [PRACA_DUPLO(duplo)], datas });
      await banco.comTeto(30000, { porSemana: 3 });
      await p.montar.olhar(T, agora);
      const t = await tela();
      expect(t.campanhas.map((c) => [c.nome, c.lojaId, c.quando, c.quantos])).toEqual([['Dia das Mães', null, { dia: '2027-05-03', hora: '11:00' }, 54]]);
      // Entra no teto de maio: não conta na soma das propostas de abril.
      expect(t.teto?.comAsPropostas).toBeNull();
      const conta = ((await p.propostas.uma(quem.presidente, null, t.campanhas[0].id, agora)) as any).conta;
      expect([conta.mes, conta.outroMes, conta.cabe]).toEqual(['2027-05-01', true, 30000]);
    });

    it('com pouco teto, ela é do tamanho que cabe: no máximo 60% dele, e nunca mais do que está livre', async () => {
      await asDuas();
      await banco.comTeto(5000);
      await p.montar.olhar(T, agora);
      const [c] = (await tela()).campanhas;
      // 60% de R$ 50,00 são R$ 30,00: 93 mensagens.
      expect([c.quantos, c.custo]).toEqual([93, 2992]);
      expect(((await p.propostas.uma(quem.presidente, null, c.id, agora)) as any).quem).toMatchObject({ controle: 10, recebem: 93, naoCabem: 75 });
    });

    it('quem recebe é quem ainda pode: o mesmo telefone é uma pessoa só, quem saiu num cadastro saiu, e o cliente só do iFood nem entra', async () => {
      const [a, b] = await s.gente(12);
      await s.gente(5, { canal: 'ifood' });
      await s.gente(3, { t: T2, loja: null });
      // O mesmo celular, em outro cadastro e com o 55 na frente: pediu de novo, e já tinha pedido para sair.
      const outro = await banco.novo('cliente', { tenant_id: T, nome: 'De novo', telefone: `55${a.telefone}`, opt_out_marketing: true });
      await banco.novo('pedido_externo', { tenant_id: T, unidade_id: banco.centro.id, canal: 'cardapio', status: 'concluido', cliente_id: outro, criado_em: naLoja('2027-04-05', '19:00') });
      await s.sair(b);
      await banco.comTeto(30000);
      const c = await p.quem.contexto(T, agora);
      expect(await p.quem.contar(c, { id: randomUUID(), unidadeId: banco.centro.id, publico: { produtoIds: [], nome: 'Pediram', dias: 90 }, soMaiores: false, saiEm: agora + DIA })).toEqual({
        combinam: 12, sairam: 2, semIdade: 0, oferta: 0, naoCabem: 0, controle: 1, recebem: 9,
      });
    });

    it('no máximo 2 ofertas por mês, por mais longe que estejam uma da outra; o aviso de cashback não é oferta', async () => {
      const [a, b, c] = await s.gente(3);
      await banco.novo('relacionamento_config', { tenant_id: T, intervalo_ofertas_dias: 3 });
      await s.jaRecebeu([a, b], '2027-04-02');
      await s.jaRecebeu([a], '2027-04-06');
      await s.jaRecebeu([b], '2027-03-30');
      await s.jaRecebeu([c], '2027-04-11', { oferta: false, tipo: 'cashback' });
      const x = await p.quem.contexto(T, agora);
      const contar = (saiEm: string) => p.quem.contar(x, { id: randomUUID(), unidadeId: null, publico: { produtoIds: [], nome: 'Pediram', dias: 90 }, soMaiores: false, saiEm: Date.parse(saiEm) });
      expect(await contar(naLoja('2027-04-20', '18:00'))).toMatchObject({ combinam: 3, oferta: 1, recebem: 2 });
      // Em maio o mês é outro.
      expect(await contar(naLoja('2027-05-04', '18:00'))).toMatchObject({ oferta: 0, recebem: 3 });
    });
  });

  describe('quem vê o quê', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
      s = new Semente(banco);
      p = pecas(banco);
      await s.modelo();
    });
    const DINHEIRO = /"(teto|custo|conta|media|vizinhos|porDia|centavos|sobra)":\s*[^{]/;

    it('o gerente vê a da loja dele, com quantas pessoas e por quê, e nenhum valor: nem o teto, nem o custo, nem a venda', async () => {
      process.env.LUCRO_DO_PRATO = '1';
      try {
        await asDuas();
        await banco.comTeto(30000, { porSemana: 2 });
        await p.montar.olhar(T, agora);
        const dele = await tela(quem.gerente);
        expect(dele.campanhas.map((c) => [c.nome, c.quantos])).toEqual([['A terça fraca', 200]]);
        expect(dele.campanhas[0].porque).toEqual({ fraco: { diaDaSemana: 2, queda: 35, semanas: 6 }, horaDeCostume: true });
        const uma = await p.propostas.uma(quem.gerente, banco.centro.id, dele.campanhas[0].id, agora);
        for (const x of [dele, uma]) expect(JSON.stringify(x)).not.toMatch(DINHEIRO);
        expect([dele.mudaOTeto, dele.semTeto, 'teto' in dele, 'conta' in uma]).toEqual([false, false, false, false]);
        // A da outra loja não existe para ele; a sobra em quilos é da loja, e o gerente dela vê.
        const daNorte = (await tela(quem.gerenteDoNorte)).campanhas;
        expect(daNorte.map((c) => c.porque.sobra?.sobra)).toEqual([20]);
        await recusaDe(p.propostas.uma(quem.gerente, banco.centro.id, daNorte[0].id, agora), 'PROPOSTA_NAO_ENCONTRADA');
      } finally {
        delete process.env.LUCRO_DO_PRATO;
      }
    });

    it('outra empresa não vê, não muda e não manda a daqui', async () => {
      await banco.comTeto(30000);
      const { id } = await p.decidir.pedirNova(quem.presidente, null, { pedido: randomUUID(), texto: 'Quinta tem costela no bafo.', lojaId: null }, agora);
      const lojaDeFora = await banco.novo('unidade', { tenant_id: T2, nome: 'Loja da outra empresa' });
      const deFora = await banco.usuario(T2, 'Outra Presidente', 'presidente', null);
      await banco.comPin(deFora, '482615');
      const t = await p.propostas.tela(deFora, null, agora);
      expect([t.campanhas, t.semTeto]).toEqual([[], true]);
      const nao = 'PROPOSTA_NAO_ENCONTRADA';
      await recusaDe(p.propostas.uma(deFora, null, id, agora), nao);
      await recusaDe(p.decidir.texto(deFora, null, id, { versao: 1, texto: 'Outro texto qualquer.' }, agora), nao);
      await recusaDe(p.decidir.agoraNao(deFora, null, id, { versao: 1, motivo: 'hora' }, agora), nao);
      await recusaDe(p.mandar.mandar(deFora, null, id, { pedido: randomUUID(), versao: 1, quantos: 10, frase: 'enviar 1', pin: '482615' }, agora), nao);
      await recusaDe(p.mandar.desistir(deFora, null, id, 1, agora), nao);
      await banco.q(`delete from unidade where id = $1`, [lojaDeFora]);
    });

    it('quem não é gerente nem presidente não pede, e só o presidente decide', async () => {
      await banco.comTeto(30000);
      const pedir = (u: any) => p.decidir.pedirNova(u, u.unidadeId, { pedido: randomUUID(), texto: 'Quinta tem costela no bafo.', lojaId: null }, agora);
      await recusaDe(pedir(await banco.usuario(T, 'Sônia Supervisora', 'supervisao', banco.centro)), 'SO_LEITURA');
      const { id } = await pedir(quem.gerente);
      for (const fazer of [
        () => p.decidir.texto(quem.gerente, banco.centro.id, id, { versao: 1, texto: 'Outro texto qualquer.' }, agora), () => p.decidir.agoraNao(quem.gerente, banco.centro.id, id, { versao: 1, motivo: 'hora' }, agora),
        () => p.mandar.mandar(quem.gerente, banco.centro.id, id, { pedido: randomUUID(), versao: 1, quantos: 10, frase: 'enviar 1', pin: '482615' }, agora), () => p.mandar.desistir(quem.gerente, banco.centro.id, id, 1, agora),
        () => p.ajustes.mudarOTeto(quem.gerente, { versao: 1, centavos: 50000, pin: '482615' }, agora), () => p.ajustes.mudarOsAjustes(quem.gerente, { versao: 1, porSemana: 3 }),
        () => p.ajustes.pedirOModelo(quem.gerente), () => p.pin.pagina(quem.gerente),
      ]) await recusaDe(fazer(), 'SO_PRESIDENTE');
    });
  });

  describe('o que se decide sem mandar', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
      s = new Semente(banco);
      p = pecas(banco);
      await banco.comTeto(30000);
    });
    const pedir = (texto: string, u: any = quem.presidente, o: { pedido?: string; lojaId?: string | null } = {}) =>
      p.decidir.pedirNova(u, u.unidadeId, { pedido: o.pedido ?? randomUUID(), texto, lojaId: o.lojaId ?? null }, agora);

    it('o gerente pede uma campanha: vira proposta da loja dele, para o presidente, no fim da tarde de hoje', async () => {
      await s.gente(20);
      const pedido = randomUUID();
      expect(await pedir('  Quinta tem costela\n no bafo. ', quem.gerente, { pedido })).toEqual({ id: pedido, numero: 1 });
      // O toque repetido da rede é o mesmo pedido; a mesma chave com outro texto, não.
      expect(await pedir('Quinta tem costela no bafo.', quem.gerente, { pedido })).toEqual({ id: pedido, numero: 1 });
      await recusaDe(pedir('Outra coisa bem diferente.', quem.gerente, { pedido }), 'PEDIDO_USADO');
      const [c] = (await tela()).campanhas;
      expect(c).toMatchObject({ numero: 1, sit: 'pedir', motivo: 'pedida', nome: 'Quinta tem costela no bafo', loja: 'Loja Centro', quando: { dia: HOJE, hora: '17:30' }, quantos: 18, pedidaPor: 'Gil Gerente' });
    });
    it('pede de uma loja que não é a dele, não acha; o presidente sem escolher fala para todas', async () => {
      await recusaDe(pedir('Quinta tem costela no bafo.', quem.gerente, { lojaId: banco.norte.id }), 'LOJA_NAO_ENCONTRADA');
      await pedir('Quinta tem costela no bafo.');
      expect(await linhas('motivo, unidade_id, pedida_por_nome, criada_por_nome')).toEqual([{ motivo: 'escrita', unidade_id: null, pedida_por_nome: null, criada_por_nome: 'Paula Presidente' }]);
    });
    it('sem o teto escolhido, ninguém monta campanha: a frase diz a cada um o que falta', async () => {
      await banco.q(`update campanha_teto set teto_centavos = null where tenant_id = $1`, [T]);
      expect((await recusaDe(pedir('Quinta tem costela no bafo.'), 'SEM_TETO')).message).toContain('Escolha antes o teto');
      expect((await recusaDe(pedir('Quinta tem costela no bafo.', quem.gerente), 'SEM_TETO')).message).toContain('O presidente ainda não escolheu');
    });
    it('no máximo 10 escritas por gente esperando ao mesmo tempo', async () => {
      for (let i = 0; i < 10; i++) await pedir(`Quinta tem costela número ${i}.`);
      await recusaDe(pedir('Mais uma costela.'), 'MUITAS_ESPERANDO');
    });
    it('depois das 17h, a que alguém escreve sai no dia seguinte', async () => {
      const tarde = Date.parse(naLoja(HOJE, '17:10'));
      await p.decidir.pedirNova(quem.presidente, null, { pedido: randomUUID(), texto: 'Quinta tem costela no bafo.', lojaId: null }, tarde);
      expect((await tela(quem.presidente, null, tarde)).campanhas[0].quando).toEqual({ dia: '2027-04-13', hora: '17:30' });
    });
    it('o texto diz um produto do cardápio: a proposta já leva a conta dele', async () => {
      const id = await s.produto('Praça Duplo');
      p.lucro.ler.mockResolvedValue({ pratos: [PRACA_DUPLO(id)] });
      await pedir('Hoje tem o praça duplo com batata.');
      expect((await linhas('produto_id, conta'))[0]).toMatchObject({ produto_id: id, conta: { preco: 2990 } });
    });

    it('mudar o texto passa de novo pela lei; o que ela não deixa não entra, e a versão velha também não', async () => {
      const { id } = await pedir('Quinta tem costela no bafo.');
      const e = await recusaDe(p.decidir.texto(quem.presidente, null, id, { versao: 1, texto: 'Peça hoje e concorra a um ano de lanche grátis!' }, agora), 'CAMPANHA_SEGURADA');
      expect(e.details).toMatchObject({ trecho: 'concorra', como: expect.any(String), lei: expect.any(Object) });
      expect(await p.decidir.texto(quem.presidente, null, id, { versao: 1, texto: 'Quinta tem costela no bafo para dois.' }, agora)).toMatchObject({ versao: 2, soMaiores: false });
      await recusaDe(p.decidir.texto(quem.presidente, null, id, { versao: 1, texto: 'De outra tela, com a versão velha.' }, agora), 'PROPOSTA_MUDOU');
      expect(await linhas('mensagem, versao')).toEqual([{ mensagem: 'Quinta tem costela no bafo para dois.', versao: 2 }]);
    });

    it.each([
      ['nao_gostei', '2027-05-12'], ['por_fora', '2027-04-26'], ['hora', '2027-04-19'],
    ] as const)('"Agora não" por %s: sai da lista e não volta antes de %s', async (motivo, volta) => {
      const { id } = await pedir('Quinta tem costela no bafo.');
      expect(await p.decidir.agoraNao(quem.presidente, null, id, { versao: 1, motivo }, agora)).toEqual({ guardado: true, volta });
      expect((await tela()).campanhas).toEqual([]);
      await recusaDe(p.decidir.agoraNao(quem.presidente, null, id, { versao: 1, motivo }, agora), 'PROPOSTA_MUDOU');
    });

    it('o gerente pede que esta saia: fica o nome de quem pediu primeiro', async () => {
      const { id } = await pedir('Quinta tem costela no bafo.');
      expect(await p.decidir.pedirEsta(quem.gerente, banco.centro.id, id, agora)).toEqual({ pedida: true, por: 'Gil Gerente' });
      expect(await p.decidir.pedirEsta(quem.gerenteDoNorte, banco.norte.id, id, agora)).toEqual({ pedida: true, por: 'Gil Gerente' });
      expect((await tela()).campanhas[0].pedidaPor).toBe('Gil Gerente');
    });

    it('"Usar esta": o texto no lugar do sorteio só entra com o Clube ligado, porque promete prêmio em todo pedido', async () => {
      const TEXTO = 'Peça hoje e concorra a um ano de lanche grátis!';
      await recusaDe(segurarPelaLei(banco.db, { tenantId: T, unidadeId: null, quemId: quem.presidente.colaboradorId, saiEm: AGORA }, [TEXTO]), 'CAMPANHA_SEGURADA');
      await banco.q(`update campanha_proposta set criada_em = $2 where tenant_id = $1`, [T, AGORA]);
      const [c] = (await tela()).campanhas;
      expect(c).toMatchObject({ sit: 'segurada', escritaPor: 'Paula Presidente', quantos: null, custo: null, quando: { dia: HOJE } });
      expect((await p.propostas.uma(quem.presidente, null, c.id, agora)) as any).toMatchObject({ mensagem: TEXTO, lei: oQueSeguraNaCampanha(TEXTO, HOJE), quem: null });
      await recusaDe(p.decidir.usar(quem.presidente, null, c.id, 1, agora), 'CLUBE_DESLIGADO');
      await banco.novo('clube_config', { tenant_id: T, surpresa_ativo: true, surpresa_gatilhos: JSON.stringify({ entregue: { ativo: true } }) });
      try {
        expect(await p.decidir.usar(quem.presidente, null, c.id, 1, agora)).toMatchObject({ versao: 2 });
      } finally {
        await banco.q(`delete from clube_config where tenant_id = $1`, [T]);
      }
      expect((await tela()).campanhas[0]).toMatchObject({ sit: 'pedir', nome: 'Peça hoje e raspe o seu prêmio' });
    });

    it('"Escrever outra" no lugar da segurada: a regra confere, e ela vira proposta', async () => {
      await recusaDe(segurarPelaLei(banco.db, { tenantId: T, unidadeId: banco.centro.id, quemId: null, saiEm: AGORA }, ['Chegou depois de 40 minutos? É grátis!']), 'CAMPANHA_SEGURADA');
      const [{ id }] = await linhas('id');
      await recusaDe(p.decidir.texto(quem.presidente, null, id, { versao: 1, texto: 'Se atrasar, a entrega sai de graça.' }, agora), 'CAMPANHA_SEGURADA');
      await p.decidir.texto(quem.presidente, null, id, { versao: 1, texto: 'Acompanhe a entrega pelo mapa.' }, agora);
      expect(await linhas('situacao, lei, nome')).toEqual([{ situacao: 'esperando', lei: null, nome: 'Acompanhe a entrega pelo mapa' }]);
    });

    it('a tela pergunta enquanto a pessoa escreve: o que segura e o que só pede cuidado', async () => {
      expect(p.decidir.conferir('Terça tem batata em dobro.')).toEqual({ segura: null, avisos: [] });
      expect(p.decidir.conferir('Chope em dobro na sexta').segura).toMatchObject({ regra: 'bebida' });
      expect(p.decidir.conferir('Última chance: é só hoje!')).toMatchObject({ segura: null, avisos: [{ regra: 'ultima_chance' }] });
    });
  });

  describe('a rotina', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
      s = new Semente(banco);
      p = pecas(banco);
    });
    it('a que ninguém respondeu a tempo sai da lista na hora, e a rotina a fecha', async () => {
      await banco.comTeto(30000);
      await p.decidir.pedirNova(quem.presidente, null, { pedido: randomUUID(), texto: 'Quinta tem costela no bafo.', lojaId: null }, agora);
      const depois = Date.parse(naLoja(HOJE, '17:31'));
      expect((await tela(quem.presidente, null, depois)).campanhas).toEqual([]);
      expect(await p.rotina.volta(depois, T)).toEqual({ empresas: 1, propostas: 0 });
      expect(await linhas('situacao')).toEqual([{ situacao: 'passou' }]);
    });
    it('procura a proposta a partir das 6 da manhã; sem o teto escolhido, a empresa nem entra', async () => {
      await asDuas();
      expect(await p.rotina.volta(agora, T)).toEqual({ empresas: 0, propostas: 0 });
      await banco.comTeto(30000);
      expect(await p.rotina.volta(Date.parse(naLoja(HOJE, '05:50')), T)).toEqual({ empresas: 1, propostas: 0 });
      expect(await p.rotina.volta(Date.parse(naLoja(HOJE, '06:05')), T)).toEqual({ empresas: 1, propostas: 1 });
    });
    it('a chave desligada: nada anda e nenhuma porta responde', async () => {
      await banco.comTeto(30000);
      process.env.CAMPANHAS_COM_TETO = '0';
      try {
        expect(await p.rotina.volta(agora, T)).toEqual({ empresas: 0, propostas: 0 });
        const fora = 'CAMPANHAS_INDISPONIVEL';
        await recusaDe(p.decidir.pedirNova(quem.presidente, null, { pedido: randomUUID(), texto: 'Quinta tem costela no bafo.', lojaId: null }, agora), fora);
        await recusaDe(p.mandar.mandar(quem.presidente, null, randomUUID(), { pedido: randomUUID(), versao: 1, quantos: 1, frase: 'enviar 1', pin: '482615' }, agora), fora);
        await recusaDe(p.ajustes.mudarOTeto(quem.presidente, { versao: 1, centavos: 50000, pin: '482615' }, agora), fora);
        await recusaDe(p.resultados.tela(quem.presidente, null, agora), fora);
      } finally {
        process.env.CAMPANHAS_COM_TETO = '1';
      }
    });
  });
}
