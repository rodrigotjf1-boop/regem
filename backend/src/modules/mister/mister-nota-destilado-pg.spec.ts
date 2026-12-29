import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import type { NotaNoMister } from '../../common/nota-por-foto';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { EstoqueService } from '../estoque/estoque.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { RecebimentoService } from '../recebimento/recebimento.service';
import { lerAndamento, linhasDoAndamento } from './mister-andamento';
import { abrirOMisterDasCompras, botao, type MisterDasCompras } from './mister-compras-pg.teste-spec';
import { MisterDocumentosService } from './mister-documentos.service';
import { destiladoParaAIa, respostaDoDestilado } from './mister-nota-destilado';
import { MisterNotasService } from './mister-notas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BEBIDA DESTILADA NA NOTA POR FOTO (CF-12, fase F5) contra o Postgres: o Mister não lança o produto marcado, diz por que e onde se faz, e o
// resto da nota só segue quando a pessoa deixa a bebida fora. Sem a marca, a nota entra como sempre. A nota, o estoque, o pedido e o Financeiro
// são os serviços de verdade; de mentira, a leitura da IA e o que sairia no WhatsApp. Sem TEST_PG_URL fica pulada. Tudo inventado.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-nota-destilado-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const DAS_NOTAS = ['439_mister_documento.sql', '441_mister_nota.sql', '475_mister_lista_compra.sql', '495_mister_lista_lida.sql', '503_mister_modelos_de_compra.sql', '518_mister_documento_codigo_unico.sql'];
const LIGADAS = { MISTER_DOCUMENTOS: '1', MISTER_NOTAS: '1', MISTER_CUPOM: '1' };
/** O fornecedor inventado, com um CNPJ que só fecha a conta do dígito. */
const CNPJ = '11444777000161';
const NA_NOTA = {
  gin: { descricao: 'GIN NACIONAL 750ML', codigo: 'G1', quantidade: 6, unidade: 'GF', centavos: 36_000, estoque: 'garrafa', nome: 'Gin nacional' },
  limao: { descricao: 'LIMAO TAHITI', codigo: 'L1', quantidade: 10, unidade: 'KG', centavos: 5_000, estoque: 'kg', nome: 'Limão' },
} as const;
type Produto = keyof typeof NA_NOTA;

descrever('a bebida destilada na nota por foto do Mister (Postgres)', () => {
  const T = randomUUID();
  const antes = Object.keys(LIGADAS).map((k) => [k, process.env[k]] as const);
  let m: MisterDasCompras;
  let documentos: MisterDocumentosService;
  let loja: string;
  /** A presidente, e o gerente da loja. */
  let [renata, bruno] = [] as unknown as AuthUser[];
  const item: Record<Produto, string> = { gin: '', limao: '' };
  /** O que a IA lê, uma resposta por chamada. */
  const lidos: object[] = [];

  beforeAll(async () => {
    m = await abrirOMisterDasCompras('mister-nota-destilado', DAS_NOTAS);
    Object.assign(process.env, LIGADAS);
    await m.q(`insert into empresa (id, nome) values ($1, 'Bar de Teste')`, [T]);
    loja = await inserir(m.daSemente, 'unidade', { tenant_id: T, nome: 'Centro' });
    renata = await m.pessoa(T, 'Renata', 'presidente', null);
    bruno = await m.pessoa(T, 'Bruno', 'gerente', loja);
    await m.ligar(renata, bruno);
    for (const k of Object.keys(NA_NOTA) as Produto[])
      item[k] = await inserir(m.daSemente, 'item_estoque', { tenant_id: T, unidade_id: loja, nome: NA_NOTA[k].nome, unidade_medida: NA_NOTA[k].estoque });

    const { db, s, numero, entrada, propostas } = m;
    const ia: any = { temAcesso: async () => true, pedir: async () => ({ texto: JSON.stringify(lidos.shift() ?? {}), parou: 'end_turn' }) };
    const financeiro = new FinanceiroService(db, s.auditoria, {} as any);
    const recebimentos = new RecebimentoService(db, s.auditoria, { emit: () => true } as any);
    const notas = new MisterNotasService(db, numero, ia, recebimentos, financeiro, new EstoqueService(db, s.auditoria), s.auditoria, m.ferramentas, undefined, undefined, s.compras);
    const conversa: any = { daEmpresa: async () => ({ documentosLigado: true, documentosModo: 'perguntar' }) };
    documentos = new MisterDocumentosService(db, numero, ia, financeiro, conversa, entrada, s.auditoria, notas, undefined, propostas);
    Object.assign(numero, { baixarMidia: async () => ({ buffer: Buffer.from('uma foto de mentira') }) });
    notas.onModuleInit();
    documentos.onModuleInit();
  });
  afterAll(async () => {
    for (const [k, v] of antes)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    if (!m) return;
    await limpar();
    await m.fechar([T]);
  });

  /** O que um teste deixou: a nota, a entrada, a conta e o que a conversa aprendeu do fornecedor. */
  async function limpar(): Promise<void> {
    for (const t of ['mister_documento', 'mister_de_para', 'lancamento_caixa', 'titulo_financeiro', 'movimento_estoque', 'recebimento_item', 'recebimento', 'compra_item', 'compra_lista'])
      await m.q(`delete from ${t} where tenant_id = $1`, [T]);
  }
  beforeEach(async () => {
    await limpar();
    m.ditas.length = lidos.length = 0;
    await marcar('sim');
  });

  // ─── A nota, e o que ficou dela ──────────────────────────────────────────

  const marcar = (destilado: 'sim' | null) =>
    m.q(`update item_estoque set alcool = $2, destilado = $2, destilado_em = case when $2::text is null then null else now() end where id = $1`, [item.gin, destilado]);
  const linha = (qual: Produto, o: object = {}) => {
    const l = NA_NOTA[qual];
    return {
      descricao: l.descricao, codigo: l.codigo, quantidade: l.quantidade, unidade: l.unidade, valorUnitarioCentavos: l.centavos / l.quantidade, valorTotalCentavos: l.centavos,
      insumoId: item[qual], insumoNome: l.nome, unidadeDoEstoque: l.estoque, fator: 1, fatorProposto: null, fatorConfirmado: true, estado: 'ligado', sugestoes: [], ...o,
    };
  };
  const aNota = (o: object = {}): NotaNoMister => ({
    chave: null, numero: '77', emitenteNome: 'Adega Exemplo', emitenteCnpj: CNPJ, valorTotalCentavos: 41_000, duplicatas: [], especie: 'nota', itens: [linha('gin'), linha('limao')], ...o,
  }) as any;
  /** A nota já lida, no passo em que a conversa parou. */
  const guarda = async (nota: NotaNoMister, situacao: 'confirmar' | 'falta' = 'confirmar', motivo = 'itens_ligados'): Promise<string> =>
    (
      await m.q(
        `insert into mister_documento (tenant_id, colaborador_id, telefone_final, tipo, situacao, motivo, valor_centavos, beneficiario, dados)
         values ($1, $2, '0000', 'nota', $3, $4, $5, 'Adega Exemplo', $6) returning id::text as id`,
        [T, renata.colaboradorId, situacao, motivo, nota.valorTotalCentavos, JSON.stringify({ nota })],
      )
    )[0].id;
  const situacao = async (id: string): Promise<string> => (await m.q(`select situacao from mister_documento where id = $1`, [id]))[0].situacao;
  /** O que entrou no estoque, por produto. */
  const entrou = async (): Promise<Record<string, number>> =>
    Object.fromEntries((await m.q(`select item_id::text as item, sum(quantidade)::float8 as q from movimento_estoque where tenant_id = $1 group by 1`, [T])).map((x) => [Object.entries(item).find(([, id]) => id === x.item)?.[0], x.q]));
  const contas = async (): Promise<string[]> => (await m.q(`select valor::float8 as valor, status from titulo_financeiro where tenant_id = $1 order by created_at`, [T])).map((x) => `${x.valor} ${x.status}`);
  /** O que o Mister decorou deste fornecedor. */
  const decorou = async (): Promise<unknown[]> => m.q(`select item_id::text as item from mister_de_para where tenant_id = $1`, [T]);
  const titulos = (d: { botoes?: { titulo: string }[] }): string[] => (d.botoes ?? []).map((b) => b.titulo);
  /** O toque num botão, e a única resposta do Mister. */
  async function toca(u: AuthUser, botaoId: string) {
    const { ditas } = await m.toca(u, botaoId);
    expect(ditas).toHaveLength(1);
    return ditas[0];
  }
  const pelaIa = async (en: object): Promise<any> => m.ferramentas.executar(await m.escopo(renata), 'documento_em_andamento', en as any);
  const andamento = async (): Promise<string> => {
    const a = await lerAndamento(m.db, T, renata.colaboradorId);
    return linhasDoAndamento(a.documentos, a.listas, true).join('\n');
  };
  /** Um pedido aberto, com 6 garrafas de gin e 10 kg de limão, e o retrato dele como a nota o guarda. */
  async function pedidoAberto() {
    const id = await inserir(m.daSemente, 'compra_lista', { tenant_id: T, unidade_id: loja, nome: 'Adega de sexta', status: 'aberta' });
    const itensDoPedido: { compraItemId: string; itemId: string; nome: string; quantidade: number }[] = [];
    for (const k of Object.keys(NA_NOTA) as Produto[]) {
      const compraItemId = await inserir(m.daSemente, 'compra_item', { tenant_id: T, lista_id: id, item_id: item[k], quantidade: NA_NOTA[k].quantidade });
      itensDoPedido.push({ compraItemId, itemId: item[k], nome: NA_NOTA[k].nome, quantidade: NA_NOTA[k].quantidade });
    }
    return {
      retrato: { listaId: id, nome: 'Adega de sexta', fornecedor: null, criado: '07/01', itens: 2, batem: 2, resposta: 'receber', unidadeId: loja, itensDoPedido },
      situacao: async () => (await m.q(`select status from compra_lista where id = $1`, [id]))[0].status as string,
    };
  }

  // ─── Sem a marca ─────────────────────────────────────────────────────────

  it('sem o produto marcado, nada muda: a nota inteira entra pelo "Lançar", e a IA lê que ela está pronta', async () => {
    await marcar(null);
    const id = await guarda(aNota());
    const visto = await pelaIa({ acao: 'ver' });
    expect(visto.dados.situacao).toBe('pronto, esperando o toque em "Lançar"');
    expect(visto.dados).not.toHaveProperty('porQueNaoLanca');
    expect(await andamento()).toContain('esperando o toque em "Lançar"');
    expect((await toca(renata, `doc:lancar:${id}`)).texto).toContain('Lancei em Estoque › Pedidos e nas contas a pagar: 2 itens no estoque.');
    expect([await entrou(), await contas(), await situacao(id)]).toEqual([{ gin: 6, limao: 10 }, ['410 aberto'], 'lancado']);
  });

  // ─── Com a marca ─────────────────────────────────────────────────────────

  it('a foto: a primeira resposta já diz por que não dá e onde se faz, sem o "Lançar"', async () => {
    const lida = (['gin', 'limao'] as const).map((k) => {
      const l = NA_NOTA[k];
      return { descricao: l.descricao, codigo: l.codigo, quantidade: String(l.quantidade), unidade: l.unidade, valorUnitario: String(l.centavos / l.quantidade / 100), valorTotal: `${l.centavos / 100},00` };
    });
    // As duas linhas já conhecidas deste fornecedor: a nota sai da leitura pronta para o resumo.
    await m.q(`insert into mister_de_para (tenant_id, fornecedor_cnpj, chave, item_id, fator, unidade_nota) values ($1, $2, 'cod:g1', $3, 1, 'GF'), ($1, $2, 'cod:l1', $4, 1, 'KG')`, [T, CNPJ, item.gin, item.limao]);
    lidos.push(
      { tipo: 'nota', legivel: true },
      { chave: null, emitenteNome: 'Adega Exemplo', emitenteCnpj: CNPJ, numero: '78', valorTotal: '410,00', duplicatas: [], itens: lida, legivel: true },
    );
    const quem = { telefone: m.telefoneDe(renata), tenantId: T, colaboradorId: renata.colaboradorId, unidadeId: null, nivel: 'presidente' as const, nome: 'Renata' };
    expect(await documentos.receber(quem, { tipo: 'imagem', id: '1', mime: 'image/jpeg' }, `wamid.${randomUUID()}`)).toBe(true);
    const [guardado] = await m.q(`select id::text as id, situacao, motivo, dados->'nota' as nota from mister_documento where tenant_id = $1`, [T]);
    expect([guardado.situacao, guardado.motivo]).toEqual(['confirmar', 'itens_ligados']);
    expect(m.ditas.map(({ texto, botoes }) => ({ texto, botoes }))).toEqual([respostaDoDestilado(guardado.id, guardado.nota, ['Gin nacional'])]);
    expect(await entrou()).toEqual({});
  });

  it('marcada depois do resumo, o "Lançar" de antes não lança nada, por mais que se toque, e a nota segue aberta', async () => {
    const id = await guarda(aNota());
    for (let vez = 0; vez < 2; vez++) expect(await toca(renata, `doc:lancar:${id}`)).toMatchObject(respostaDoDestilado(id, aNota(), ['Gin nacional']));
    expect([await entrou(), await contas(), await situacao(id)]).toEqual([{}, [], 'confirmar']);
  });

  it('"Deixar fora": o resto volta ao resumo e entra; a bebida não, e o Mister não decora que ela fica de fora', async () => {
    const id = await guarda(aNota());
    const resumo = await toca(renata, botao(await toca(renata, `doc:lancar:${id}`), 'Deixar fora'));
    expect(titulos(resumo)).toEqual(['Lançar', 'Cancelar']);
    expect(resumo.texto).toContain('• GIN NACIONAL 750ML, 6 GF → fora do estoque\n• LIMAO TAHITI, 10 KG → Limão');
    expect((await toca(renata, botao(resumo, 'Lançar'))).texto).toContain('Lancei em Estoque › Pedidos e nas contas a pagar: 1 item no estoque.');
    // A despesa é a da nota inteira: a garrafa foi paga.
    expect([await entrou(), await contas(), await situacao(id)]).toEqual([{ limao: 10 }, ['410 aberto'], 'lancado']);
    expect((await decorou()).filter((x: any) => !x.item)).toEqual([]);
    expect((await toca(renata, `doc:sd:${id}`)).texto).toBe('Esta nota já foi respondida.');
  });

  it('com o pedido, quem recebe é a tela dele: nada entra, ele fica aberto, e nem o botão de outra nota deixa a bebida de fora', async () => {
    const pedido = await pedidoAberto();
    const id = await guarda(aNota({ pedido: pedido.retrato, comoLancar: 'estoque' }));
    const d = await toca(renata, `doc:lancar:${id}`);
    expect(d.texto).toContain('Receba este pedido em *Estoque › Pedidos*. Por aqui, eu não lancei nada.');
    expect(titulos(d)).toEqual(['Cancelar']);
    expect((await toca(renata, `doc:sd:${id}`)).texto).toBe(d.texto);
    expect([await entrou(), await contas(), await situacao(id), await pedido.situacao()]).toEqual([{}, [], 'confirmar', 'aberta']);
    expect((await toca(renata, botao(d, 'Cancelar'))).texto).toBe('Certo: não lancei a nota.');
  });

  it('a falta do pedido: a bebida que veio de outro lugar também não entra por aqui; a cancelada segue', async () => {
    const pedido = await pedidoAberto();
    const nota = aNota({ itens: [linha('limao')], valorTotalCentavos: 5_000, pedido: pedido.retrato, comoLancar: 'estoque' });
    const id = await guarda(nota, 'falta', 'diferencas');
    const veioDeOutro = { produto: 'Gin nacional', decisao: 'outro_lugar', fornecedor: 'Mercado Exemplo', valor: 360, forma: 'pix' };
    expect(await pelaIa({ acao: 'pedido', faltas: [veioDeOutro] })).toEqual({ ok: false, dados: { erro: destiladoParaAIa(nota, ['Gin nacional']) } });
    expect((await m.q(`select dados->'nota'->'pedido'->'decisoes' as d from mister_documento where id = $1`, [id]))[0].d).toBeNull();
    const r = await pelaIa({ acao: 'pedido', faltas: [{ produto: 'Gin nacional', decisao: 'cancelado' }] });
    expect(r).toMatchObject({ ok: true, dados: { gravado: true, feito: ['Gin nacional: sai do pedido (cancelado).'] } });
    expect(titulos(r.mensagens[0])).toEqual(['Lançar', 'Cancelar']);
    await toca(renata, `doc:lancar:${id}`);
    expect([await entrou(), await pedido.situacao()]).toEqual([{ limao: 10 }, 'recebida']);
  });

  it('o cupom: só a despesa passa; "Estoque e despesa" para na bebida', async () => {
    const cupom = (o: object = {}) => aNota({ especie: 'cupom', dataEmissao: hojeISO(), formaPagamento: 'pix', ...o });
    const id = await guarda(cupom(), 'falta', 'como_lancar');
    expect((await toca(renata, `doc:cl:${id}:e`)).texto).toContain('Dê a entrada deste cupom inteiro em *Estoque › Recebimento*.');
    expect([await entrou(), await contas(), await situacao(id)]).toEqual([{}, [], 'confirmar']);

    const outro = await guarda(cupom({ numero: '79' }), 'falta', 'como_lancar');
    const resumo = await toca(renata, `doc:cl:${outro}:d`);
    expect(titulos(resumo)).toEqual(['Lançar', 'Cancelar']);
    await toca(renata, botao(resumo, 'Lançar'));
    expect([await entrou(), await contas(), await situacao(outro)]).toEqual([{}, ['410 pago'], 'lancado']);
  });

  it('a IA sabe por que a nota está parada, no bloco da conversa e na consulta, e só deixa a linha fora quando a pessoa diz', async () => {
    await guarda(aNota());
    const motivo = destiladoParaAIa(aNota(), ['Gin nacional']);
    const visto = await pelaIa({ acao: 'ver' });
    expect(visto.dados).toMatchObject({ porQueNaoLanca: motivo, situacao: 'parado: tem bebida destilada, e o motivo está em porQueNaoLanca' });
    expect(await andamento()).toContain(`: lido e PARADO. ${motivo}`);

    const r = await pelaIa({ acao: 'alterar', alteracoes: [{ linha: 1, tipo: 'fora' }] });
    expect(r).toMatchObject({ ok: true, dados: { gravado: true, lancado: false } });
    expect(titulos(r.mensagens[0])).toEqual(['Lançar', 'Cancelar']);
    expect(await andamento()).toContain('esperando o toque em "Lançar"');
    // O limão deixado de fora ensina, como sempre; a bebida, não.
    expect(await decorou()).toEqual([]);
    await pelaIa({ acao: 'alterar', alteracoes: [{ linha: 2, tipo: 'fora' }] });
    expect(await decorou()).toEqual([{ item: null }]);
  });

  it('ligar a linha à bebida, pela conversa, para a nota na hora', async () => {
    await guarda(aNota({ itens: [linha('gin', { insumoId: null, insumoNome: null, unidadeDoEstoque: null, fator: null, fatorConfirmado: false, estado: 'item' }), linha('limao')] }), 'falta', 'item:0');
    expect(await andamento()).not.toContain('PARADO');
    const r = await pelaIa({ acao: 'alterar', alteracoes: [{ linha: 1, tipo: 'ligar', insumo: 'Gin nacional' }] });
    expect(r.ok).toBe(true);
    expect(r.mensagens[0].texto).toContain('*Gin nacional* é bebida destilada');
    expect(titulos(r.mensagens[0])).toEqual(['Deixar fora', 'Cancelar']);
  });

  it('deixar fora é da presidente: o gerente recebe a recusa, e a nota fica como estava', async () => {
    const id = await guarda(aNota());
    expect((await toca(bruno, `doc:sd:${id}`)).texto).toBe('Lançar nota por foto, por enquanto, é só com o presidente.');
    const [{ estados }] = await m.q(`select jsonb_path_query_array(dados, '$.nota.itens[*].estado') as estados from mister_documento where id = $1`, [id]);
    expect(estados).toEqual(['ligado', 'ligado']);
  });
});
