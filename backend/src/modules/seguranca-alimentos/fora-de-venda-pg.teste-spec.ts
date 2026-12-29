import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { foraDeVendaAqui, MOTIVO_FORA_DE_VENDA } from '../../common/fora-de-venda';
import { CardapioService } from '../cardapio/cardapio.service';
import { AlimentosPinService } from './alimentos-pin.service';
import { travaDaEmpresa } from './alimentos.comum';
import { AGORA, codigos, recusaDe, type BancoDosAlimentos, type LojaDoTeste, type QuemMexe } from './banco-dos-alimentos.teste-spec';
import { ForaDeVendaService, type DeOnde } from './fora-de-venda.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// TIRAR DE VENDA E VOLTAR A VENDER no banco de verdade: quem pode, em que loja, o que vai junto, o que volta e o PIN. Que a trava vale no
// balcão, no cardápio, na 99, no totem e no servidor da loja está provado onde ela mora (`cardapio/fora-de-venda-pg.spec.ts`,
// `vendas/fora-de-venda-nas-vendas-pg.spec.ts` e `sync/fora-de-venda-no-sync-pg.spec.ts`).

const PIN = '482913';
const A_MAO: DeOnde = { origem: 'a_mao' };
const doCaso = (origemId: string): DeOnde => ({ origem: 'caso', origemId });

export function provaDoForaDeVenda(banco: BancoDosAlimentos): void {
  const { q, T, T2 } = banco;

  describe('tirar de venda e voltar a vender', () => {
    let quem: QuemMexe;
    let servico: ForaDeVendaService;
    let costela: string;
    let ligado: { totem: boolean; avisados: (string | null)[] };

    const montar = (db: any, auditoria: any = banco.auditoria): ForaDeVendaService => {
      const publicar = {
        filaDoIfood: async () => null,
        totemLigado: async () => ligado.totem,
        tvLigada: async () => false,
        publicarNoTotem: async (_t: string, loja: string | null) => (ligado.avisados.push(loja), { publicado: true, frase: 'Publicado no totem.', semConexao: false }),
      };
      const flash = { flashProdutos: async () => undefined, flashPausas: async () => undefined };
      const nada = undefined as any;
      const cardapio = new (CardapioService as any)(db, nada, nada, nada, nada, nada, { emit: () => true }, flash, auditoria);
      cardapio.logger = { warn: () => undefined, log: () => undefined, error: () => undefined, debug: () => undefined };
      return new ForaDeVendaService(db, auditoria, cardapio, publicar as any, new AlimentosPinService(db, banco.auditoria));
    };
    const tirar = (u: AuthUser, produtoId: string, de: DeOnde, unidade: string | null = u.unidadeId ?? null, pedido = randomUUID()) => servico.tirar(u, unidade, { ...de, produtoId, pedido });
    const combo = async (nome: string, partes: string[], t = T): Promise<string> => {
      const id = await banco.produto(nome, { t, tipo: 'combo' });
      for (const p of partes) await banco.novo('produto_combo_item', { tenant_id: t, combo_produto_id: id, componente_produto_id: p, quantidade: 1 });
      return id;
    };
    /** Fora de venda, pela porta que a venda usa. */
    const fora = async (loja: LojaDoTeste | null, ...ids: string[]): Promise<string[]> =>
      (await Promise.all(ids.map((id) => foraDeVendaAqui(banco.db, loja ? T : T2, loja?.id ?? null, [id])))).map((l) => l.map((x) => x.nome).join('+'));
    const abertas = (t = T) => q(`select count(*)::int as n from alimentos_fora_de_venda where tenant_id = $1 and voltou_em is null`, [t]).then((r) => r[0].n as number);
    const daLista = async (u: AuthUser, produtoId: string, unidade: string | null = u.unidadeId ?? null) => (await servico.lista(u, unidade)).itens.find((i) => i.produto.id === produtoId);
    /** O corpo que a tela manda: tudo o que a lista mostrou, com o PIN. */
    const voltar = async (u: AuthUser, produtoId: string, o: { pin?: string; lojas?: string[]; visto?: string; unidade?: string | null } = {}) => {
      const unidade = o.unidade === undefined ? (u.unidadeId ?? null) : o.unidade;
      const item = await daLista(u, produtoId, unidade);
      return servico.voltar(u, unidade, {
        produtoId, pin: o.pin ?? PIN, visto: o.visto ?? item?.visto ?? 'a'.repeat(24), lojaIds: o.lojas ?? (item?.lojas ?? []).flatMap((l) => (l.id ? [l.id] : [])),
      });
    };

    beforeEach(async () => {
      quem = await banco.quemMexe();
      ligado = { totem: false, avisados: [] };
      servico = montar(banco.db);
      costela = await banco.produto('Costela na brasa', { codigo: 'COS1' });
    });

    // ─── Tirar ────────────────────────────────────────────────────────────

    it('pelo caso, sai só na loja dele, com os combos que levam o prato, e a trilha diz quem tirou e por quê', async () => {
      const trio = await combo('Trio da brasa', [costela]);
      await combo('Mesa cheia', [trio]); // o combo que leva o combo
      const caso = await banco.caso({ numero: '4821' });
      ligado.totem = true;

      const antes = await servico.retrato(quem.gerente, banco.centro.id, costela, doCaso(caso));
      expect(antes).toMatchObject({ fora: false, podeTirar: true, combos: ['Mesa cheia', 'Trio da brasa'], pedidos: [], aviso: null, lojas: [{ id: banco.centro.id, nome: 'Loja Centro', fora: null }] });
      expect(antes.canais.map((c) => [c.canal, c.situacao])).toEqual([['balcao', 'sai'], ['cardapio', 'sai'], ['totem', 'sai']]);
      expect(await abertas()).toBe(0); // olhar não tira

      const r = await tirar(quem.gerente, costela, doCaso(caso));
      expect(r).toMatchObject({ fora: true, repetido: false, podeTirar: false, frase: 'Fora de venda em todos os canais da loja.' });
      expect(r.lojas).toEqual([{ id: banco.centro.id, nome: 'Loja Centro', fora: { desde: 'às 10:40', quem: 'Gil Gerente', porQue: 'Caso do pedido 4821, no Atendimento' } }]);
      expect(ligado.avisados).toEqual([banco.centro.id]);

      expect(await fora(banco.centro, costela, trio)).toEqual(['Costela na brasa', 'Costela na brasa+Trio da brasa']);
      expect(await fora(banco.norte, costela, trio)).toEqual(['', '']);
      expect(await q(`select distinct motivo from produto_pausa_estoque where tenant_id = $1 and pausado`, [T])).toEqual([{ motivo: MOTIVO_FORA_DE_VENDA }]);
      const [linha] = await banco.trilhaDaqui('tirou_de_venda');
      expect(linha).toMatchObject({ de: costela, loja: banco.centro.id, detalhe: { produto: 'Costela na brasa', lojas: ['Loja Centro'], combos: ['Mesa cheia', 'Trio da brasa'], origem: 'caso', origemId: caso } });
    });

    it('quem alcança o caso: o gerente da outra loja, a outra empresa e quem só lê não tiram, e nada é gravado', async () => {
      const caso = await banco.caso({});
      const comum = await banco.caso({ sinais: ['pedido_atrasado'] }); // sem o sinal, o painel não existe
      await recusaDe(tirar(quem.gerenteDoNorte, costela, doCaso(caso)), 'CASO_NAO_ENCONTRADO');
      await recusaDe(tirar(quem.gerente, costela, doCaso(comum)), 'CASO_NAO_ENCONTRADO');
      await recusaDe(tirar(quem.gerente, costela, doCaso(await banco.caso({ t: T2, loja: { id: randomUUID() } as any }))), 'CASO_NAO_ENCONTRADO');
      await recusaDe(tirar(quem.gerente, await banco.produto('Prato da vizinha', { t: T2 }), doCaso(caso)), 'PRATO_NAO_ENCONTRADO');
      await recusaDe(tirar(quem.supervisora, costela, doCaso(caso)), 'SO_LEITURA');
      const suporte = { ...quem.gerente, categoria: 'suporte' } as AuthUser;
      await recusaDe(tirar(suporte, costela, doCaso(caso)), 'SO_LEITURA');
      expect(await servico.retrato(suporte, banco.centro.id, costela, doCaso(caso))).toMatchObject({ podeTirar: false });
      expect(await abertas()).toBe(0);
      // O presidente alcança o caso com outra loja no seletor.
      expect(await tirar(quem.presidente, costela, doCaso(caso), banco.norte.id)).toMatchObject({ lojas: [{ id: banco.centro.id }] });
    });

    it('à mão, a loja é a escolhida ou a que está em uso; todas de uma vez, só o presidente', async () => {
      await recusaDe(tirar(quem.presidente, costela, A_MAO), 'ESCOLHA_A_LOJA');
      await recusaDe(tirar(quem.gerente, costela, { ...A_MAO, todas: true }), 'SO_PRESIDENTE');
      await recusaDe(tirar(quem.gerente, costela, { ...A_MAO, lojaId: banco.norte.id }), 'LOJA_NAO_ENCONTRADA');
      expect(await abertas()).toBe(0);

      expect(await tirar(quem.gerente, costela, A_MAO)).toMatchObject({ lojas: [{ id: banco.centro.id, fora: { porQue: 'Tirado à mão' } }] });
      // As outras vêm depois: a que já estava fora continua com quem tirou primeiro.
      const todas = await tirar(quem.presidente, costela, { ...A_MAO, todas: true });
      expect(todas.lojas.map((l) => [l.nome, l.fora?.quem])).toEqual([['Loja Centro', 'Gil Gerente'], ['Loja Norte', 'Paula Presidente']]);
      expect(await abertas()).toBe(2);
    });

    it('o caso que veio sem a loja: a tela avisa, e sai em todas para o presidente e só na dele para o gerente', async () => {
      const caso = await banco.caso({});
      await q(`update atendimento_chamado set unidade_id = null where id = $1`, [caso]);
      expect(await servico.retrato(quem.gerente, banco.centro.id, costela, doCaso(caso))).toMatchObject({ aviso: 'O caso não diz de que loja é: o prato sai de venda na sua loja.', lojas: [{ nome: 'Loja Centro' }] });
      expect(await tirar(quem.presidente, costela, doCaso(caso))).toMatchObject({ aviso: 'O caso não diz de que loja é: o prato sai de venda em todas as lojas.', lojas: [{ nome: 'Loja Centro' }, { nome: 'Loja Norte' }] });
      expect(await fora(banco.norte, costela)).toEqual(['Costela na brasa']);
    });

    it('o mesmo toque duas vezes vale um; o toque usado em outro prato é recusado; dois juntos gravam uma linha só', async () => {
      const caso = await banco.caso({});
      const pedido = randomUUID();
      expect(await tirar(quem.gerente, costela, doCaso(caso), banco.centro.id, pedido)).toMatchObject({ repetido: false });
      expect(await tirar(quem.gerente, costela, doCaso(caso), banco.centro.id, pedido)).toMatchObject({ repetido: true, fora: true, frase: 'Fora de venda em todos os canais da loja.' });
      await recusaDe(tirar(quem.gerente, await banco.produto('Picanha'), doCaso(caso), banco.centro.id, pedido), 'PEDIDO_USADO');
      // Outra pessoa, outro toque: já estava fora, e a tela diz.
      expect((await tirar(quem.presidente, costela, doCaso(caso))).frase).toMatch(/^Já estava fora de venda\. /);
      expect(await abertas()).toBe(1);

      const frango = await banco.produto('Frango grelhado');
      const r = await banco.aoMesmoTempo(
        (c) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(T)]),
        [() => tirar(quem.gerente, frango, doCaso(caso)), () => tirar(quem.presidente, frango, doCaso(caso))],
      );
      expect(codigos(r)).toEqual(['feito', 'feito']);
      expect(r.map((x: any) => x.value.repetido).sort()).toEqual([false, true]);
      expect(await abertas()).toBe(2);
    });

    it('falhou no meio, nada fica pela metade: nem a trava, nem o registro', async () => {
      const caso = await banco.caso({});
      for (const quebrado of [montar(banco.queFalha('insert into alimentos_fora_de_venda')), montar(banco.db, banco.semTrilha)]) {
        await expect(quebrado.tirar(quem.gerente, banco.centro.id, { ...doCaso(caso), produtoId: costela, pedido: randomUUID() })).rejects.toThrow('falha de propósito');
        expect([await abertas(), ...(await fora(banco.centro, costela))]).toEqual([0, '']);
      }
    });

    // ─── Voltar ─────────────────────────────────────────────────────────

    it('volta com o PIN, com os combos que saíram por causa dele, e a linha guarda quem devolveu', async () => {
      await banco.comPin(quem.gerente, PIN);
      const trio = await combo('Trio da brasa', [costela]);
      await tirar(quem.gerente, costela, doCaso(await banco.caso({ numero: '4821' })));
      expect((await servico.lista(quem.gerente, banco.centro.id)).itens).toEqual([
        {
          produto: { id: costela, nome: 'Costela na brasa' }, combos: ['Trio da brasa'], visto: expect.stringMatching(/^[0-9a-f]{24}$/),
          lojas: [{ id: banco.centro.id, nome: 'Loja Centro', desde: 'às 10:40', quem: 'Gil Gerente', porQue: 'Caso do pedido 4821, no Atendimento' }],
        },
      ]);

      expect(await voltar(quem.gerente, costela)).toEqual({ repetido: false, frase: 'Costela na brasa voltou à venda. Voltou junto: Trio da brasa.' });
      expect(await fora(banco.centro, costela, trio)).toEqual(['', '']);
      expect(await servico.lista(quem.gerente, banco.centro.id)).toEqual({ itens: [], podeVoltar: true });
      expect(await q(`select count(*)::int as n, count(*) filter (where voltou_por = $2 and voltou_por_nome = 'Gil Gerente')::int as dele from alimentos_fora_de_venda where tenant_id = $1`, [T, quem.gerente.colaboradorId])).toEqual([{ n: 2, dele: 2 }]);
      expect((await banco.trilhaDaqui('voltou_a_vender'))[0]).toMatchObject({ de: costela, detalhe: { produto: 'Costela na brasa', combos: ['Trio da brasa'], esgotados: [] } });
      // O segundo toque não gasta PIN nem diz que fez.
      expect(await voltar(quem.gerente, costela, { pin: '000000', lojas: [banco.centro.id] })).toEqual({ repetido: true, frase: 'Costela na brasa já está à venda.' });
    });

    it('o PIN: o errado conta e diz quantas restam, no quinto para, e nada volta; quem não o criou é mandado criar', async () => {
      await tirar(quem.gerente, costela, A_MAO);
      await recusaDe(voltar(quem.gerente, costela), 'SEM_PIN');
      await banco.comPin(quem.gerente, PIN);
      await recusaDe(voltar(quem.gerente, costela, { pin: '12' }), 'PIN_FORMATO');
      for (const restam of [4, 3, 2, 1]) expect(await recusaDe(voltar(quem.gerente, costela, { pin: '111222' }), 'PIN_ERRADO')).toMatchObject({ details: { restam } });
      expect(await recusaDe(voltar(quem.gerente, costela, { pin: '111222' }), 'PIN_BLOQUEADO')).toMatchObject({ details: { restam: 0 } });
      await recusaDe(voltar(quem.gerente, costela), 'PIN_BLOQUEADO'); // nem o certo, depois disso
      expect(await fora(banco.centro, costela)).toEqual(['Costela na brasa']);
      // A trilha conta os erros, e nunca o que foi digitado.
      const erros = await banco.trilhaDaqui('pin_errado');
      expect([erros.length, JSON.stringify(erros).includes('111222')]).toEqual([5, false]);
      // Quem só lê e quem é de outra loja nem chegam ao PIN.
      await recusaDe(voltar({ ...quem.gerente, categoria: 'suporte' } as AuthUser, costela), 'SO_LEITURA');
      await recusaDe(voltar(quem.gerenteDoNorte, costela, { lojas: [banco.centro.id] }), 'LOJA_NAO_ENCONTRADA');
    });

    it('mudou enquanto a tela estava aberta: recusa antes do PIN, e o que a outra pessoa tirou de novo não volta', async () => {
      await banco.comPin(quem.gerente, PIN);
      await tirar(quem.gerente, costela, A_MAO);
      const { visto } = (await daLista(quem.gerente, costela))!;
      await voltar(quem.gerente, costela);
      // O toque antigo, refeito agora pelo celular que estava sem sinal, não tira de novo nem diz que tirou.
      const [{ pedido }] = await q(`select pedido::text from alimentos_fora_de_venda where tenant_id = $1`, [T]);
      expect(await tirar(quem.gerente, costela, A_MAO, banco.centro.id, pedido)).toMatchObject({ repetido: true, fora: false, frase: 'Costela na brasa já voltou à venda depois deste toque.' });
      await tirar(quem.presidente, costela, doCaso(await banco.caso({})));
      await recusaDe(voltar(quem.gerente, costela, { visto, pin: '111222' }), 'MUDOU');
      expect(await fora(banco.centro, costela)).toEqual(['Costela na brasa']);
      expect(await q(`select count(*)::int as n from alimentos_pin where tenant_id = $1 and erros > 0`, [T])).toEqual([{ n: 0 }]);
    });

    it('o combo de dois pratos tirados espera os dois; sozinho, ele não volta', async () => {
      await banco.comPin(quem.gerente, PIN);
      const picanha = await banco.produto('Picanha');
      const familia = await combo('Combo família', [costela, picanha]);
      await tirar(quem.gerente, costela, A_MAO);
      await tirar(quem.gerente, picanha, A_MAO);
      const { itens } = await servico.lista(quem.gerente, banco.centro.id);
      expect(itens.map((i) => [i.produto.nome, i.combos])).toEqual([['Costela na brasa', ['Combo família']], ['Picanha', ['Combo família']]]);

      const visto = (id: string) => q(`select id::text from alimentos_fora_de_venda where produto_id = $1 and voltou_em is null`, [id]);
      expect(await visto(familia)).toHaveLength(1);
      expect(await voltar(quem.gerente, costela)).toEqual({ repetido: false, frase: 'Costela na brasa voltou à venda. Combo família segue fora: leva Picanha.' });
      expect(await fora(banco.centro, costela)).toEqual(['']);
      expect((await fora(banco.centro, familia))[0]).toContain('Combo família');
      // Ele continua na lista, preso à outra parte; e o prato que falta o devolve.
      expect((await servico.lista(quem.gerente, banco.centro.id)).itens.map((i) => [i.produto.nome, i.combos])).toEqual([['Picanha', ['Combo família']]]);
      expect((await voltar(quem.gerente, picanha)).frase).toBe('Picanha voltou à venda. Voltou junto: Combo família.');
      expect(await fora(banco.centro, familia)).toEqual(['']);

      // O combo tirado por si não volta enquanto o prato dele estiver fora, e o que saiu à mão não volta de carona.
      await tirar(quem.gerente, familia, A_MAO);
      await tirar(quem.gerente, costela, A_MAO);
      await recusaDe(voltar(quem.gerente, familia), 'PARTE_FORA_DE_VENDA');
      expect((await voltar(quem.gerente, costela)).frase).toBe('Costela na brasa voltou à venda.');
      expect((await fora(banco.centro, familia))[0]).toBe('Combo família');
      expect((await voltar(quem.gerente, familia)).frase).toBe('Combo família voltou à venda.');
    });

    it('de várias lojas, volta só na escolhida, e a lista de cada um mostra a dele', async () => {
      await banco.comPin(quem.presidente, PIN);
      await tirar(quem.presidente, costela, { ...A_MAO, todas: true });
      expect((await servico.lista(quem.gerenteDoNorte, banco.norte.id)).itens[0].lojas.map((l) => l.nome)).toEqual(['Loja Norte']);
      expect(await voltar(quem.presidente, costela, { lojas: [banco.norte.id] })).toMatchObject({ repetido: false });
      expect([...(await fora(banco.centro, costela)), ...(await fora(banco.norte, costela))]).toEqual(['Costela na brasa', '']);
      expect((await servico.lista(quem.gerenteDoNorte, banco.norte.id)).itens).toEqual([]);
      await recusaDe(voltar(quem.presidente, costela, { lojas: [] }), 'ESCOLHA_A_LOJA');
    });

    it('o que voltou sem insumo no estoque aparece esgotado, e a frase diz', async () => {
      await banco.comPin(quem.gerente, PIN);
      const lata = await banco.insumo('Refrigerante em lata');
      const refri = await banco.produto('Refrigerante', { tipo: 'revenda', item: lata });
      await q(`update produto set controla_estoque = true where id = $1`, [refri]);
      await tirar(quem.gerente, refri, A_MAO);
      expect((await voltar(quem.gerente, refri)).frase).toBe('Refrigerante voltou à venda. Refrigerante: falta insumo no estoque, e aparece esgotado até a entrada.');
      expect(await fora(banco.centro, refri)).toEqual(['']);
      expect(await q(`select pausado, motivo from produto_pausa_estoque where produto_id = $1 and unidade_id = $2`, [refri, banco.centro.id])).toEqual([{ pausado: true, motivo: 'Estoque do insumo esgotado' }]);
    });

    it('a empresa sem loja cadastrada: a trava fica no próprio produto, e volta pelo mesmo caminho', async () => {
      const dona = await banco.usuario(T2, 'Vera Presidente', 'presidente', null);
      await banco.comPin(dona, PIN);
      const bolo = await banco.produto('Bolo da vizinha', { t: T2 });
      expect(await tirar(dona, bolo, A_MAO)).toMatchObject({ fora: true, lojas: [{ id: null, nome: null }] });
      expect(await fora(null, bolo)).toEqual(['Bolo da vizinha']);
      expect((await servico.lista(quem.presidente, null)).itens).toEqual([]); // a outra empresa não aparece
      expect(await voltar(dona, bolo)).toEqual({ repetido: false, frase: 'Bolo da vizinha voltou à venda.' });
      expect([await fora(null, bolo), await abertas(T2)]).toEqual([[''], 0]);
    });

    it('a peça desligada: não se tira, mas o que está fora continua na lista e volta com o PIN', async () => {
      await banco.comPin(quem.gerente, PIN);
      await tirar(quem.gerente, costela, A_MAO);
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      try {
        await recusaDe(tirar(quem.gerente, await banco.produto('Picanha'), A_MAO), 'ALIMENTOS_INDISPONIVEL');
        await recusaDe(servico.retrato(quem.gerente, banco.centro.id, costela, A_MAO), 'ALIMENTOS_INDISPONIVEL');
        expect((await servico.lista(quem.gerente, banco.centro.id)).itens).toHaveLength(1);
        expect(await voltar(quem.gerente, costela)).toMatchObject({ repetido: false });
      } finally {
        process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      }
    });

    // ─── Os pedidos que já estão com o prato ──────────────────────────────────────

    it('mostra os pedidos em aberto que levam o prato, com a situação de cada um, e não cancela nenhum', async () => {
      const trio = await combo('Trio da brasa', [costela]);
      const monte = await banco.produto('Monte o seu');
      const suco = await banco.produto('Suco', { codigo: 'SUC1' });
      const h = (horas: number) => new Date(AGORA.getTime() + horas * 3_600_000).toISOString();
      const venda = async (o: { loja?: LojaDoTeste | null; status?: string; itens: [string, string, number][]; mesa?: string; senha?: number; em?: string; cartao?: string }): Promise<string> => {
        const loja = o.loja === undefined ? banco.centro.id : (o.loja?.id ?? null);
        const id = await banco.novo('comanda', { tenant_id: T, unidade_id: loja, status: o.status ?? 'fechada', mesa: o.mesa ?? null, senha: o.senha ?? null, aberta_em: o.em ?? h(-0.5) });
        const cartao = o.cartao ? await banco.novo('producao_pedido', { tenant_id: T, unidade_id: loja, comanda_id: id, status: o.cartao, criado_em: o.em ?? h(-0.5) }) : null;
        for (const [produto, descricao, quantidade] of o.itens) {
          const item = await banco.novo('comanda_item', { tenant_id: T, comanda_id: id, produto_id: produto, descricao, quantidade, preco_unitario: 10 });
          if (cartao) await banco.novo('producao_pedido_item', { tenant_id: T, pedido_id: cartao, comanda_item_id: item, descricao, quantidade });
        }
        return id;
      };
      let numero = 100;
      const doCanal = async (o: { status: string; comanda?: string | null; loja?: LojaDoTeste | null; canal?: string; display?: string; itens?: any[]; mais?: Record<string, unknown> }) =>
        banco.novo('pedido_externo', {
          tenant_id: T, unidade_id: o.loja === undefined ? banco.centro.id : (o.loja?.id ?? null), canal: o.canal ?? 'cardapio', display_id: o.display ?? null, numero: numero++, status: o.status,
          comanda_id: o.comanda ?? null, itens: JSON.stringify(o.itens ?? []), criado_em: h(-0.5), ...o.mais,
        });
      const COSTELA: [string, string, number] = [costela, 'Costela na brasa', 1];

      await doCanal({ status: 'confirmado', canal: 'ifood', display: '6214', comanda: await venda({ itens: [COSTELA, [suco, 'Suco', 1]] }) }); // 100
      await doCanal({ status: 'pronto', comanda: await venda({ itens: [[trio, 'Trio da brasa', 2]] }) }); // 101
      await doCanal({ status: 'despachado', comanda: await venda({ itens: [COSTELA] }), mais: { despachado_em: h(-1) } }); // 102
      await doCanal({ status: 'despachado', comanda: await venda({ itens: [COSTELA] }), mais: { despachado_em: h(-20) } }); // já terminou
      await doCanal({ status: 'confirmado', comanda: await venda({ itens: [COSTELA] }), mais: { agendamento: h(8) } }); // 104, para as 18:40
      await doCanal({ status: 'novo', itens: [{ codigo: 'COS1', descricao: 'Costela (promoção)', quantidade: 3 }] }); // 105, pelo código
      await doCanal({ status: 'novo', itens: [{ descricao: 'costela na BRASA', quantidade: 1 }], loja: null }); // 106, pelo nome e sem a loja
      await doCanal({ status: 'novo', itens: [{ codigo: 'COS1', descricao: 'Costela', quantidade: 1 }], mais: { status_pagamento: 'aguardando' } }); // espera o Pix
      await doCanal({ status: 'cancelado', comanda: await venda({ itens: [COSTELA] }) });
      await doCanal({ status: 'confirmado', loja: banco.norte, comanda: await venda({ loja: banco.norte, itens: [COSTELA] }) });
      await doCanal({ status: 'confirmado', comanda: await venda({ itens: [[suco, 'Suco', 1]] }) });
      await venda({ status: 'aberta', mesa: '12', itens: [COSTELA], cartao: 'preparo', em: h(-0.4) });
      const comOpcao = await venda({ status: 'aberta', mesa: 'Mesa 7', itens: [[monte, 'Monte o seu', 1]], em: h(-0.3) });
      const [{ id: item }] = await q(`select id from comanda_item where comanda_id = $1`, [comOpcao]);
      await banco.novo('comanda_item_complemento', { tenant_id: T, comanda_item_id: item, tipo: 'opcional', nome: 'Costela', produto_ref_id: costela });
      await venda({ senha: 45, itens: [COSTELA], cartao: 'pronto', em: h(-0.2) });
      await venda({ senha: 46, itens: [COSTELA], cartao: 'entregue', em: h(-0.2) });

      const { pedidos } = await tirar(quem.gerente, costela, doCaso(await banco.caso({})));
      expect(pedidos.map((p) => [p.situacaoDita, p.numero, p.quando, p.leva.join(' + ')])).toEqual([
        ['Na cozinha', expect.stringMatching(/^Pedido 100 · .*6214/), 'às 10:10', 'Costela na brasa'],
        ['Na cozinha', 'Mesa 12', 'às 10:16', 'Costela na brasa'],
        ['Ainda não aceito', expect.stringContaining('Pedido 105'), 'às 10:10', '3 Costela (promoção)'],
        ['Ainda não aceito', expect.stringContaining('Pedido 106'), 'às 10:10', 'costela na BRASA'],
        ['Pronto', expect.stringContaining('Pedido 101'), 'às 10:10', '2 Trio da brasa'],
        ['Pronto', 'Balcão, senha 45', 'às 10:28', 'Costela na brasa'],
        ['Na mesa', 'Mesa 7', 'às 10:22', 'Monte o seu'],
        ['Saiu para entrega', expect.stringContaining('Pedido 102'), 'às 10:10', 'Costela na brasa'],
        ['Agendado', expect.stringContaining('Pedido 104'), 'Para às 18:40', 'Costela na brasa'],
      ]);
      expect(pedidos.map((p) => p.loja)).toEqual(['Loja Centro', 'Loja Centro', 'Loja Centro', null, 'Loja Centro', 'Loja Centro', 'Loja Centro', 'Loja Centro', 'Loja Centro']);
      expect(await q(`select count(*)::int as n from pedido_externo where tenant_id = $1 and status = 'cancelado'`, [T])).toEqual([{ n: 1 }]); // o que já estava
    });
  });
}
