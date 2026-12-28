import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { repetirNaCorridaDeCatalogo } from '../../../common/corrida-de-catalogo';
import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { cnpjDeTeste, montarContas, PIN as PIN_DAS_CONTAS, type EmpresaDeTeste } from '../../contas-a-pagar/contas-pg.teste-spec';
import { fotoDeTeste } from '../../estoque/destilado.teste-spec';
import {
  abrirABancada, aParteDaNuvem, CIDADE, deram, inserir, inserirVarias, recusa, semearALojaDoPrototipo, type Bancada, type LojaDoPrototipo,
} from '../compras-prontas.semente.teste-spec';
import { AGORA, FORNECEDORES, HOJE, type ChaveFornecedor } from '../compras-prontas.teste-spec';
import { lerQuemRecebe } from '../envio/envio.banco';
import { comoATelaManda, montarOsServicos, RedeDeMentira, type Servicos } from '../envio/envio.bancada.teste-spec';
import { DO_DESENHO, em, ENTREGAS_DO_DESENHO, lancadaAs, LICENCAS_DO_DESENHO, naDoca, VENDEM_NO_DESENHO, type Doca, type DoDesenho } from './entregas.bancada.teste-spec';
import type { FornecedorNaGaveta } from './fornecedores.telas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O FORNECEDOR EM CADASTROS (F4, CF-13 a CF-15, mig 635) contra Postgres de verdade, com a rede de mentira: nenhuma mensagem sai daqui. O que se
// prova: a lista e a gaveta do desenho saem do que foi recebido; a nota lançada no dia seguinte não conta como atraso; a licença avisa e não trava; o
// recado sai pelo caminho dos pedidos; o contato só muda com o PIN do presidente, por uma porta só, e o antigo recebe um aviso no endereço antigo; e
// nada disso traz valor em reais. Tudo inventado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fornecedores-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const PIN = '482913';
const NOVO = { nome: 'Sônia Prado', email: 'sonia.prado@exemplo.test', telefone: '(21) 98888-1234' };
/** O produto de cada nota, e as duas da Serra Azul que vieram com caixa a menos. */
const VEIO: Readonly<Partial<Record<DoDesenho, string>>> = { horti: 'tomate', mesa: 'bacon', litoral: 'cerveja', serra: 'blend', claro: 'caixa', queijos: 'minas' };
const FALTARAM = ['2027-01-05', '2027-01-08'];

const calarOLog = (): string[] => {
  const registros: string[] = [];
  for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((m: unknown) => void registros.push(String(m)));
  return registros;
};

descrever('o fornecedor em Cadastros (Postgres)', () => {
  const [T, V] = [randomUUID(), randomUUID()];
  let bancada: Bancada;
  let p: LojaDoPrototipo;
  let rede: RedeDeMentira;
  let s: Servicos;
  let doca: Doca;
  /** A presidente; o gerente do Centro e a do Norte; quem recebe a mercadoria; e a presidente da empresa ao lado. */
  let [renata, bruna, lia, ana, vera] = [] as unknown as AuthUser[];

  const q = (texto: string, valores: unknown[] = []) => bancada.q(texto, valores);

  beforeAll(async () => {
    bancada = await abrirABancada('fornecedores-pg', { envio: true });
    process.env.RESEND_API_KEY = 're_de_mentira';
    rede = new RedeDeMentira();
    s = montarOsServicos(bancada.db, rede);
    await q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Vizinha de Teste')`, [T, V]);
    p = await semearALojaDoPrototipo(q, T, CIDADE + 5);
    const daDoca = (u: AuthUser): AuthUser => ({ ...u, permissoes: { ...u.permissoes, estoque: { ver: true, criar: true } } }) as any;
    renata = await bancada.pessoa(T, 'Renata', 'presidente', null);
    bruna = daDoca(await bancada.pessoa(T, 'Bruna', 'gerente', p.centro));
    lia = daDoca(await bancada.pessoa(T, 'Lia', 'gerente', p.norte));
    ana = daDoca(await bancada.pessoa(T, 'Ana', 'supervisao', p.centro));
    await inserir(q, 'unidade', { tenant_id: V, nome: 'Única' });
    vera = await bancada.pessoa(V, 'Vera', 'presidente', null);
    for (const u of [renata, bruna, vera]) await q('update colaborador set email = $2 where id = $1', [u.colaboradorId, `${u.nome!.toLowerCase()}@loja.test`]);
    for (const u of [renata, bruna, vera]) await bancada.comPin(u, PIN, 'girassol na varanda');

    // A Adega só existe na aba Preços: aqui, ela já saiu do cadastro. Cada um dos sete vende o que o desenho diz.
    await q('update fornecedor set deleted_at = $2 where id = $1', [p.fornecedor.adega, AGORA.toISOString()]);
    await q('update item_estoque set fornecedor_id = null where tenant_id = $1', [T]);
    await q('delete from item_fornecedor where tenant_id = $1', [T]);
    for (const c of DO_DESENHO)
      for (const [nome, categoria] of VENDEM_NO_DESENHO[c]) {
        const [ja] = await q('update item_estoque set fornecedor_id = $3, categoria = $4 where tenant_id = $1 and nome = $2 returning id', [T, nome, p.fornecedor[c], categoria]);
        const id = ja?.id ?? (await inserir(q, 'item_estoque', { tenant_id: T, unidade_id: p.centro, nome, unidade_medida: 'unidade', fornecedor_id: p.fornecedor[c], categoria }));
        if (nome === 'Caixa de hambúrguer') p.item.caixa = id;
        if (nome === 'Queijo de minas') p.item.minas = id;
      }
    doca = naDoca(q, T, p, () => ana);
    for (const c of DO_DESENHO) for (const [dia, depois] of ENTREGAS_DO_DESENHO[c]) await entregou(c, `${dia}T${lancadaAs(c, depois)}`, { faltou: c === 'serra' && FALTARAM.includes(dia) });
    // O WhatsApp da loja, por QR Code. Horti e Serra Azul disseram que aceitam receber por ele.
    await inserir(q, 'cardapio_config', { tenant_id: T, token: randomUUID().slice(0, 12), ativo: true, nome_publico: 'Burger da Praça', provedor: 'evolution', evolution_instancia: `teste-${T.slice(0, 8)}` });
  });
  afterAll(() => bancada?.fechar([T, V]));

  let marca = 0;
  let registros: string[] = [];
  let aMais: string[] = [];
  beforeEach(async () => {
    process.env.COMPRAS_PRONTAS = '1';
    rede.saidas = [];
    rede.noEmail = async () => rede.aceito();
    jest.spyOn(global, 'fetch').mockImplementation(rede.fetch as any);
    registros = calarOLog();
    // O que o teste de antes mudou volta ao desenho.
    for (const t of ['compra_envio', 'compra_rascunho', 'compra_licenca', 'compra_fornecedor', 'compra_pin', 'compra_ajuste']) await q(`delete from ${t} where tenant_id = $1`, [T]);
    if (aMais.length) {
      await q('delete from compra_diferenca where documento_id = any($1::uuid[])', [aMais]);
      await q('delete from recebimento_item where recebimento_id = any($1::uuid[])', [aMais]);
      await q('delete from recebimento where id = any($1::uuid[])', [aMais]);
      aMais = [];
    }
    await q(`insert into compra_ajuste (tenant_id, ultimo_numero, mandar_por) values ($1, 3, 'whatsapp')`, [T]);
    await inserirVarias(q, 'compra_fornecedor', DO_DESENHO.map((c) => {
      const e = FORNECEDORES[c].entrega!;
      return { tenant_id: T, fornecedor_id: p.fornecedor[c], dias: e.dias, entrega_as: e.entregaAs, pede_ate: e.pedeAte };
    }));
    await q(
      `update fornecedor f set contato = x.contato, telefone = '(21) 90000-0000', email = x.chave || '@exemplo.test'
         from jsonb_to_recordset($2::jsonb) as x(id uuid, chave text, contato text) where f.id = x.id and f.tenant_id = $1`,
      [T, JSON.stringify(DO_DESENHO.map((c) => ({ id: p.fornecedor[c], chave: c, contato: FORNECEDORES[c].contato })))],
    );
    for (const [c, dia] of [['horti', '2026-10-05'], ['serra', '2026-11-12']] as const) await s.ajustes.salvarAceite(renata, p.fornecedor[c], { em: dia, telefone: '(21) 90000-0000' }, AGORA);
    await inserirVarias(q, 'compra_licenca', Object.entries(LICENCAS_DO_DESENHO).map(([c, validade], i) => ({
      id: randomUUID(), tenant_id: T, fornecedor_id: p.fornecedor[c as DoDesenho], numero: `3550308-47${i}`, validade, foto_ref: fotoDeTeste(T),
      guardada_em: em('2026-11-20T09:00').toISOString(), guardada_por: renata.colaboradorId,
    })));
    marca = Number((await q('select coalesce(max(seq), 0) as seq from audit_log where tenant_id = $1', [T]))[0].seq);
  });
  afterEach(() => jest.restoreAllMocks());

  // ─── Os passos de cada teste ─────────────────────────────────────────────

  /** Uma nota avulsa dele, confirmada nesta hora. `dia`: o da entrega, quando ela foi lançada depois. `faltou`: veio uma caixa de 20 kg a menos. */
  async function entregou(c: ChaveFornecedor, quando: string, o: { dia?: string; loja?: string; faltou?: boolean } = {}): Promise<string> {
    const { id } = await doca.nota(c, quando, [{ item: VEIO[c as DoDesenho] ?? 'bacon', pediu: 40, veio: o.faltou ? 20 : 40, motivo: o.faltou ? 'parcial' : 'ok', custo: 10 }], { dia: o.dia, loja: o.loja });
    return id;
  }
  const mais = async (...x: Parameters<typeof entregou>): Promise<void> => void aMais.push(await entregou(...x));
  const listar = (quem = renata, unidade: string | null = p.centro, quando = AGORA) => s.fornecedores.listar(quem, unidade, quando);
  const ver = (c: ChaveFornecedor, quem = renata, unidade: string | null = p.centro, quando = AGORA) => s.fornecedores.ver(quem, unidade, p.fornecedor[c], quando);
  const naLista = async (c: ChaveFornecedor, quem = renata) => (await listar(quem)).itens.find((i) => i.id === p.fornecedor[c])!;
  type Passo = 'mudarFicha' | 'guardarLicenca' | 'tirarLicenca' | 'prepararRecado' | 'mudarContato';
  const fazer = <P extends Passo>(passo: P, c: ChaveFornecedor, corpo: object, quem = renata, quando = AGORA): ReturnType<Servicos['fornecedores'][P]> =>
    s.fornecedores[passo](quem, p.centro, p.fornecedor[c], corpo, quando) as ReturnType<Servicos['fornecedores'][P]>;
  const previa = (id: string, quem = renata, quando = AGORA) => s.envios.previa(quem, p.centro, { itens: [{ id }] }, quando);
  const mandar = async (id: string, o: { pin?: string; quem?: AuthUser; quando?: Date } = {}) =>
    (await s.envios.mandar(o.quem ?? renata, p.centro, comoATelaManda(await previa(id, o.quem, o.quando), { pin: o.pin }), o.quando ?? AGORA)).envios[0];
  const contatoDe = async (c: ChaveFornecedor) => (await q('select contato, telefone, email from fornecedor where id = $1', [p.fornecedor[c]]))[0];
  const trilha = () => q('select acao, detalhe, tipo, entidade_tipo, entidade_id from audit_log where tenant_id = $1 and seq > $2 order by seq', [T, marca]);
  const acoes = async () => (await trilha()).map((x) => x.acao);

  // ─── A lista e a gaveta ──────────────────────────────────────────────────

  it('a lista do desenho sai do que foi recebido, e "nunca entregou" é a mesma conta que pede o PIN no primeiro pedido', async () => {
    const { faixa, itens } = await listar();
    expect(itens.map((i) => [i.nome, i.vende, i.como, `${i.licenca.nome} ${i.licenca.sub}`.trim(), i.selos.map((x) => x.nome).join(' e ')])).toEqual([
      ['Hortifrúti Vale Verde', 'Verdura e fruta', 'Atrasou 4 de 6', 'Em dia Até 30/04/2027', 'Costuma atrasar'],
      ['Distribuidora Boa Mesa', 'Bacon e queijo', 'No horário nas últimas 6', 'Vence em 6 dias Em 18/01', 'Licença pede você'],
      ['Bebidas Litoral', 'Cerveja e refrigerante', 'Atrasou 1 de 6', 'Não mandou', 'Licença pede você'],
      ['Laticínios Dois Irmãos', 'Queijo', 'Nunca entregou', 'Não mandou', 'Licença pede você e Novo'],
      ['Frigorífico Serra Azul', 'Carne e frango', 'No horário nas últimas 6', 'Em dia Até 10/09/2027', 'Entrega errado'],
      ['Embalagens Rio Claro', 'Embalagem e descartáveis', 'Atrasou 1 de 6', 'Não precisa Não é alimento', 'Em dia'],
      ['Queijos da Serra', 'Queijo', 'No horário nas últimas 2', 'Em dia Até 30/11/2027', 'Em dia'],
    ]);
    expect(faixa).toEqual({ titulo: '3 licenças pedem você', texto: 'A de Distribuidora Boa Mesa vence em 18/01. Não mandaram: Bebidas Litoral e Laticínios Dois Irmãos.' });
    const recebem = await lerQuemRecebe(bancada.db, T, itens.map((i) => i.id));
    for (const i of itens) expect([i.nome, (recebem.get(i.id)?.vendeu ?? 0) > 0]).toEqual([i.nome, i.como !== 'Nunca entregou']);
  });

  it('a gaveta: as entregas, as diferenças, a licença e por onde ele recebe', async () => {
    const horti = await ver('horti');
    expect(horti).toMatchObject({
      topo: { tom: 'warn', titulo: 'Atrasou 4 das últimas 6 entregas', texto: 'Em média, 1h40. Só conto o que foi lançado no mesmo dia.' },
      licencaGuardada: { validade: '2027-04-30', vale: '30/04/2027', guardou: 'Renata, em 20/11' },
      recebePor: { quem: 'Marcos, por WhatsApp' }, semCanal: [], diferencas: [], recados: { licenca: null, hora: null },
      acoes: ['pedir_hora', 'guardar_licenca', 'tirar_licenca', 'ficha', 'contato'],
    });
    expect(horti.recebePor?.onde).toContain('Aceitou receber em 05/10');
    expect(horti.entregas.itens[0]).toEqual({ dia: '11/01', hora: 'Lançada às 09:35', selo: '1h35 depois', atrasou: true, loja: null });
    // As que vieram com caixa a menos vêm das diferenças, com a prova em outro lugar.
    const serra = await ver('serra');
    expect(serra.topo.titulo).toBe('2 das últimas 6 entregas vieram diferentes da nota');
    expect(serra.diferencas).toHaveLength(2);
    expect(serra.diferencas[0]).toEqual({ id: expect.any(String), titulo: expect.stringMatching(/a menos$/), produto: expect.stringContaining('Blend de carne'), dia: expect.any(String), selo: 'A cobrar', tom: 'warn' });
    // Sem o aceite, vai pelo e-mail dele.
    expect((await ver('mesa')).recebePor).toEqual({ quem: 'Sônia, por e-mail', onde: 'mesa@exemplo.test' });
  });

  it('a nota lançada no dia seguinte não conta como atraso, nem no lugar de outra', async () => {
    // Sexta-feira, 01/01: ele chegou às 08:00, e a nota só foi lançada no sábado, às 09:30.
    await mais('horti', '2027-01-02T09:30', { dia: '2027-01-01' });
    expect((await ver('horti')).entregas.itens.map((e) => e.dia)).toEqual(['11/01', '08/01', '06/01', '04/01', '30/12', '28/12']);
    // Quem só tem dessas não atrasa nem é pontual: não há o que medir.
    await mais('irmaos', '2027-01-09T08:00', { dia: '2027-01-08' });
    expect(await naLista('irmaos')).toMatchObject({ como: 'Sem hora para medir', situacoes: ['licenca'] });
    const g = await ver('irmaos');
    expect([g.entregas.itens, g.entregas.frase, g.selos.map((x) => x.nome)]).toEqual([
      [], 'Nenhuma entrega lançada no mesmo dia, num dia combinado, nos últimos 180 dias.', ['Licença pede você'],
    ]);
    // A lançada no mesmo dia conta, com a hora dela.
    await mais('irmaos', '2027-01-08T14:50');
    expect((await ver('irmaos')).entregas.itens).toEqual([expect.objectContaining({ dia: '08/01', selo: '50 min depois' })]);
  });

  it('a hora que mudou mede só dali em diante', async () => {
    const { versao, dias, pedeAte } = await s.ajustes.lerEntrega(renata, p.fornecedor.horti);
    await s.ajustes.salvarEntrega(renata, p.fornecedor.horti, { versao, dias, pedeAte, entregaAs: '09:00' }, AGORA);
    expect(await naLista('horti')).toMatchObject({ entrega: 'segunda, quarta e sexta, às 09:00', como: 'Sem hora para medir', situacoes: ['ok'] });
    await mais('horti', '2027-01-13T09:10');
    expect((await ver('horti', renata, p.centro, em('2027-01-13T10:00'))).entregas.itens).toEqual([expect.objectContaining({ dia: '13/01', selo: 'No horário' })]);
  });

  it('cada um vê a loja dele; em todas as lojas, cada entrega diz de qual é', async () => {
    await mais('horti', '2027-01-11T08:10', { loja: p.norte });
    const todas = await ver('horti', renata, null);
    expect(todas.entregas.itens.slice(0, 2).map((e) => `${e.loja} ${e.dia} ${e.selo}`)).toEqual(['Centro 11/01 1h35 depois', 'Norte 11/01 No horário']);
    expect((await ver('horti', bruna)).entregas.itens.map((e) => [e.loja, e.selo])[0]).toEqual([null, '1h35 depois']);
    // A do Norte vê as entregas do Norte, e nenhuma diferença do Centro.
    const daLia = await s.fornecedores.ver(lia, p.norte, p.fornecedor.horti, AGORA);
    expect(daLia).toMatchObject({ como: 'No horário na última', situacoes: ['ok'], acoes: ['guardar_licenca', 'tirar_licenca', 'ficha'] });
    expect((await ver('serra', lia, p.norte)).diferencas).toEqual([]);
  });

  it('a supervisão olha e não faz nada; a empresa ao lado não acha ninguém', async () => {
    const daAna = await ver('litoral', ana);
    expect([daAna.acoes, daAna.semCanal]).toEqual([[], []]);
    const outro = randomUUID();
    for (const id of [outro, 'horti', p.fornecedor.adega]) await recusa(s.fornecedores.ver(renata, p.centro, id, AGORA), 'FORNECEDOR_NAO_ENCONTRADO');
    expect((await s.fornecedores.listar(vera, null, AGORA)).itens).toEqual([]);
    await recusa(s.fornecedores.ver(vera, null, p.fornecedor.horti, AGORA), 'FORNECEDOR_NAO_ENCONTRADO');
    await recusa(s.fornecedores.mudarContato(vera, null, p.fornecedor.horti, { versao: '1.0', ...NOVO, pin: PIN }, AGORA), 'FORNECEDOR_NAO_ENCONTRADO');
    expect(await contatoDe('horti')).toMatchObject({ contato: 'Marcos' });
  });

  // ─── A ficha e a licença ─────────────────────────────────────────────────

  it('"não é alimento" e o critério: a licença deixa de ser pedida, e os dias de entrega não mudam', async () => {
    const antes = await ver('litoral');
    const entrega = await s.ajustes.lerEntrega(renata, p.fornecedor.litoral);
    const naoE = { versao: antes.ficha.versao, vende: 'outro' };
    const g = await fazer('mudarFicha', 'litoral', naoE);
    expect(g).toMatchObject({ alimento: { vende: false, disse: true }, licenca: { nome: 'Não precisa' }, situacoes: ['ok'], regraDaLicenca: null, acoes: ['ficha', 'contato'] });
    // O mesmo toque de novo não faz nada, nem com a versão velha.
    expect((await fazer('mudarFicha', 'litoral', naoE)).ficha.versao).toBe(g.ficha.versao);
    // O gerente escreve por que a loja compra dele.
    const comCriterio = await fazer('mudarFicha', 'litoral', { versao: g.ficha.versao, criterio: '  Entrega no domingo e troca o que vem amassado.  ' }, bruna);
    expect(comCriterio.ficha).toEqual({ versao: g.ficha.versao + 1, criterio: 'Entrega no domingo e troca o que vem amassado.' });
    await recusa(fazer('mudarFicha', 'litoral', { versao: g.ficha.versao, vende: 'alimento' }), 'FICHA_MUDOU', { fornecedor: expect.objectContaining({ ficha: comCriterio.ficha }) });
    expect((await fazer('mudarFicha', 'litoral', { versao: comCriterio.ficha.versao, criterio: ' ' })).ficha.criterio).toBeNull();
    expect(await s.ajustes.lerEntrega(renata, p.fornecedor.litoral)).toEqual(entrega);
    await recusa(fazer('mudarFicha', 'litoral', { versao: 0 }), 'CORPO_INVALIDO');
    await expect(fazer('mudarFicha', 'litoral', { versao: 0, vende: 'comida' })).rejects.toMatchObject({ status: 400 });
    await expect(fazer('mudarFicha', 'litoral', { versao: 0, criterio: null })).rejects.toMatchObject({ status: 400 });
    expect((await trilha()).map((x) => [x.acao, x.detalhe])).toEqual([
      ['mudou_ficha_do_fornecedor', { campos: ['vende'], vende: 'outro' }], ['mudou_ficha_do_fornecedor', { campos: ['criterio'] }], ['mudou_ficha_do_fornecedor', { campos: ['criterio'] }],
    ]);
  });

  it('a licença: guardar, trocar, e a tirada por engano devolve a de antes', async () => {
    const foto = fotoDeTeste(T);
    const corpo = { licencaVista: null, numero: ' 3304557-901 ', validade: '2028-01-12', foto };
    const guardada = await fazer('guardarLicenca', 'litoral', corpo, bruna);
    expect(guardada).toMatchObject({ licencaGuardada: { numero: '3304557-901', vale: '12/01/2028', foto, guardou: 'Bruna, em 12/01' }, licenca: { nome: 'Em dia', sub: 'Até 12/01/2028' }, situacoes: ['ok'] });
    // De novo, a mesma: a resposta de antes se perdeu.
    expect((await fazer('guardarLicenca', 'litoral', corpo, bruna)).licencaGuardada?.id).toBe(guardada.licencaGuardada?.id);
    // Quem ainda via "não mandou" recebe a de agora.
    const nova = { licencaVista: null, validade: null, foto: fotoDeTeste(T) };
    await recusa(fazer('guardarLicenca', 'litoral', nova), 'LICENCA_MUDOU', { fornecedor: expect.objectContaining({ licencaGuardada: guardada.licencaGuardada }) });
    // O servidor que troca pode estar com o relógio atrás: vale a que a pessoa guardou por último.
    const semPrazo = await fazer('guardarLicenca', 'litoral', { ...nova, licencaVista: guardada.licencaGuardada?.id }, renata, new Date(AGORA.getTime() - 90_000));
    expect(semPrazo).toMatchObject({ licencaGuardada: { numero: null, validade: null, vale: 'Sem prazo escrito' }, licenca: { nome: 'Em dia' } });

    const tirar = { licencaId: semPrazo.licencaGuardada?.id };
    expect((await fazer('tirarLicenca', 'litoral', tirar)).licencaGuardada).toEqual(guardada.licencaGuardada);
    expect((await fazer('tirarLicenca', 'litoral', tirar)).licencaGuardada).toEqual(guardada.licencaGuardada);
    expect((await fazer('tirarLicenca', 'litoral', { licencaId: guardada.licencaGuardada?.id })).licenca.nome).toBe('Não mandou');
    await recusa(fazer('tirarLicenca', 'mesa', tirar), 'LICENCA_NAO_ENCONTRADA');
    expect((await trilha()).map((x) => [x.acao, x.detalhe])).toEqual([
      ['guardou_licenca_do_fornecedor', { validade: '2028-01-12', trocou: false }], ['guardou_licenca_do_fornecedor', { validade: null, trocou: true }],
      ['tirou_licenca_do_fornecedor', {}], ['tirou_licenca_do_fornecedor', {}],
    ]);
  });

  it('a foto de fora e o ano digitado errado não entram; dois aparelhos guardam uma licença só', async () => {
    const corpo = { licencaVista: null, validade: '2028-01-12', foto: fotoDeTeste(T) };
    await recusa(fazer('guardarLicenca', 'litoral', { ...corpo, foto: fotoDeTeste(V) }), 'FOTO_INVALIDA');
    for (const validade of ['2207-01-12', '1927-01-12', '2027-02-30']) await recusa(fazer('guardarLicenca', 'litoral', { ...corpo, validade }), 'VALIDADE_INVALIDA');
    for (const errado of [{ ...corpo, validade: '12/01/2028' }, { ...corpo, licencaVista: undefined }, { ...corpo, valor: 1 }]) await expect(fazer('guardarLicenca', 'litoral', errado)).rejects.toMatchObject({ status: 400 });
    expect((await ver('litoral')).licencaGuardada).toBeNull();
    const juntos = await Promise.allSettled([fazer('guardarLicenca', 'litoral', corpo), fazer('guardarLicenca', 'litoral', { ...corpo, foto: fotoDeTeste(T) }, bruna)]);
    expect(deram(juntos).sort()).toEqual(['LICENCA_MUDOU', 'fez']);
    expect(await q('select count(*)::int as n from compra_licenca where tenant_id = $1 and fornecedor_id = $2', [T, p.fornecedor.litoral])).toEqual([{ n: 1 }]);
  });

  // ─── Os recados ──────────────────────────────────────────────────────────

  it('pedir a licença: a mensagem sai pelo caminho dos pedidos, com o "enviar" e o número, e a lista diz quando foi pedida', async () => {
    const { id } = await fazer('prepararRecado', 'litoral', { recado: 'licenca' });
    // Tocar de novo antes de mandar abre o mesmo rascunho.
    expect((await fazer('prepararRecado', 'litoral', { recado: 'licenca' })).id).toBe(id);
    const pr = await previa(id);
    expect(pr).toMatchObject({ tipo: 'licenca', acao: 'mandar', pin: false, valorCentavos: null, mensagens: [{ numero: 4, canal: 'email', para: 'litoral@exemplo.test' }] });
    expect(pr.mensagens[0].texto).toBe('Olá, Caio. Aqui é Burger da Praça, loja Centro.\nGuardamos a licença sanitária de quem nos vende alimento. Pode mandar uma foto da sua, com a validade?');
    await recusa(s.envios.mandar(renata, p.centro, comoATelaManda(pr, { enviar: 'enviar 9' }), AGORA), 'FRASE_ERRADA');
    expect(await mandar(id)).toMatchObject({ situacao: 'mandado' });
    expect(rede.saidas).toEqual([expect.objectContaining({ por: 'email', para: 'litoral@exemplo.test', assunto: 'Licença sanitária: Burger da Praça, loja Centro', responderPara: 'renata@loja.test' })]);

    expect((await naLista('litoral')).licenca).toEqual({ nome: 'Não mandou', tom: 'gold', sub: 'Pedida em 12/01' });
    const pedida = await ver('litoral');
    expect(pedida).toMatchObject({ recados: { licenca: { situacao: 'mandado', numero: 4 }, hora: null }, acoes: ['pedir_licenca', 'guardar_licenca', 'ficha', 'contato'] });
    // Ele respondeu: o texto aparece, e quem guarda a licença é a pessoa.
    await s.envios.responder(renata, p.centro, pedida.recados.licenca!.id, { texto: 'Segue a foto. Vale até janeiro de 2028.' }, em('2027-01-12T09:00'));
    expect((await ver('litoral', renata, p.centro, em('2027-01-12T09:05'))).recados.licenca?.respostas).toEqual([expect.objectContaining({ texto: 'Segue a foto. Vale até janeiro de 2028.' })]);
    const guardada = await fazer('guardarLicenca', 'litoral', { licencaVista: null, validade: '2028-01-12', foto: fotoDeTeste(T) }, renata, em('2027-01-12T09:10'));
    expect(guardada.licenca.sub).toBe('Até 12/01/2028');
    await recusa(fazer('prepararRecado', 'litoral', { recado: 'licenca' }), 'NAO_CABE', { fornecedor: expect.objectContaining({ situacoes: ['ok'] }) });
    expect((await trilha()).find((x) => x.acao === 'mandou_recado_ao_fornecedor')?.detalhe).toMatchObject({ recado: 'licenca', por: 'email', situacao: 'mandado' });
  });

  it('a licença que vence se pede com a data dela; o fornecedor novo pede o PIN', async () => {
    const texto = async (c: ChaveFornecedor, quando = AGORA) => {
      const { id } = await s.fornecedores.prepararRecado(renata, p.centro, p.fornecedor[c], { recado: 'licenca' }, quando);
      return previa(id, renata, quando);
    };
    expect((await texto('mesa')).mensagens[0].texto).toContain('A sua que temos vale até 18/01/2027. Pode mandar uma foto da nova, com a validade?');
    // Uma semana depois ela já venceu: o mesmo rascunho passa a dizer isso.
    expect((await texto('mesa', em('2027-01-20T07:00'))).mensagens[0].texto).toContain('A sua que temos venceu em 18/01/2027.');
    const novo = await texto('irmaos');
    expect(novo.pin).toBe(true);
    await recusa(mandar(novo.mensagens[0].rascunhoId), 'FALTA_PIN');
    expect(rede.saidas).toEqual([]);
    expect(await mandar(novo.mensagens[0].rascunhoId, { pin: PIN })).toMatchObject({ situacao: 'mandado' });
  });

  it('pedir outra hora: só a quem costuma atrasar, com a hora que a loja quer, e o cadastro não muda com isso', async () => {
    const { id } = await fazer('prepararRecado', 'horti', { recado: 'hora', pede: '07:00' }, bruna);
    // Outra hora no mesmo rascunho.
    expect((await fazer('prepararRecado', 'horti', { recado: 'hora', pede: '06:30' }, bruna)).id).toBe(id);
    const enviado = await mandar(id);
    expect(enviado).toMatchObject({ situacao: 'mandado' });
    expect(rede.saidas).toEqual([expect.objectContaining({ por: 'qr' })]);
    expect(rede.saidas[0].texto).toBe('Olá, Marcos. Aqui é Burger da Praça, loja Centro.\nO nosso combinado é segunda, quarta e sexta, às 08:00, e a entrega tem chegado depois disso. Dá para vir às 06:30?');
    expect(await ver('horti')).toMatchObject({ entrega: 'segunda, quarta e sexta, às 08:00', recados: { hora: { situacao: 'mandado' } } });

    await recusa(fazer('prepararRecado', 'horti', { recado: 'hora', pede: '08:00' }), 'HORA_IGUAL');
    for (const errado of [{ recado: 'hora' }, { recado: 'licenca', pede: '07:00' }]) await recusa(fazer('prepararRecado', 'horti', errado), 'DIGA_A_HORA');
    for (const errado of [{ recado: 'contato' }, { recado: 'hora', pede: '25:00' }, {}]) await expect(fazer('prepararRecado', 'horti', errado)).rejects.toMatchObject({ status: 400 });
    await recusa(fazer('prepararRecado', 'mesa', { recado: 'hora', pede: '09:00' }), 'NAO_CABE');
  });

  it('dois aparelhos preparam o mesmo recado, e sai um rascunho só', async () => {
    const juntos = await bancada.comAVezPresa(p.centro, 2, () => [fazer('prepararRecado', 'litoral', { recado: 'licenca' }), fazer('prepararRecado', 'litoral', { recado: 'licenca' }, bruna)]);
    expect(deram(juntos)).toEqual(['fez', 'fez']);
    expect(new Set(juntos.map((j) => (j as any).value.id)).size).toBe(1);
  });

  // ─── O contato para onde vão os pedidos (CF-14) ──────────────────────────

  it('só com o PIN do presidente; o antigo recebe um aviso no endereço antigo, que não diz o novo; e o recado seguinte pede o PIN', async () => {
    const { contato: { versao } } = await ver('mesa');
    const corpo = { versao, ...NOVO };
    await recusa(fazer('mudarContato', 'mesa', corpo), 'FALTA_PIN');
    await recusa(fazer('mudarContato', 'mesa', { ...corpo, pin: '999999' }), 'PIN_ERRADO', { restam: 4 });
    await recusa(fazer('mudarContato', 'mesa', { ...corpo, pin: PIN }, bruna), 'SO_PRESIDENTE');
    expect([rede.saidas, await contatoDe('mesa')]).toEqual([[], { contato: 'Sônia', telefone: '(21) 90000-0000', email: 'mesa@exemplo.test' }]);

    const feito = await fazer('mudarContato', 'mesa', { ...corpo, pin: PIN });
    expect(feito.aviso).toEqual({ saiu: true, texto: 'Contato mudado. O antigo foi avisado.' });
    expect(feito.fornecedor).toMatchObject({ contato: { nome: NOVO.nome, email: NOVO.email, telefone: NOVO.telefone }, recebePor: { quem: 'Sônia Prado, por e-mail', onde: NOVO.email }, recados: { licenca: null, hora: null } });
    expect(feito.fornecedor.contato.versao).not.toBe(versao);
    expect(rede.saidas).toEqual([expect.objectContaining({ por: 'email', para: 'mesa@exemplo.test', assunto: 'Contato de compras: Burger da Praça, loja Centro' })]);
    expect(rede.saidas[0].texto).toContain('Mudamos o contato para onde vão os nossos pedidos a Distribuidora Boa Mesa.');
    expect(rede.saidas[0].texto).not.toMatch(/Prado|sonia|98888/i);

    // A resposta se perdeu, e ela tocou de novo: já está feito, sem gastar o PIN nem avisar outra vez.
    expect((await fazer('mudarContato', 'mesa', { ...corpo, pin: '999999' })).aviso).toBeNull();
    expect(rede.saidas).toHaveLength(1);
    // Nada foi mandado ainda a este contato: o próximo recado pede o PIN.
    const { id } = await fazer('prepararRecado', 'mesa', { recado: 'licenca' });
    expect(await previa(id)).toMatchObject({ pin: true, mensagens: [{ para: NOVO.email }] });
    expect((await trilha()).map((x) => [x.acao, x.detalhe.campos ?? x.detalhe.recado ?? x.detalhe.em])).toEqual([
      ['compra_pin_errado', 'contato'], ['mudou_contato_do_fornecedor', ['nome', 'telefone', 'email']], ['mandou_recado_ao_fornecedor', 'contato'],
    ]);
    expect(JSON.stringify([await trilha(), registros])).not.toMatch(/exemplo\.test|98888|90000|Prado|Mudamos/);
  });

  it('só o nome não avisa ninguém; sem por onde avisar, a tela manda ligar; e a troca vale mesmo quando o aviso falha', async () => {
    const mudar = async (c: ChaveFornecedor, novo: Partial<typeof NOVO>) => {
      const { contato: k } = await ver(c);
      return fazer('mudarContato', c, { versao: k.versao, nome: k.nome ?? '', email: k.email ?? '', telefone: k.telefone ?? '', ...novo, pin: PIN });
    };
    expect(await mudar('mesa', { nome: 'Sônia Prado' })).toMatchObject({ aviso: null, fornecedor: { contato: { nome: 'Sônia Prado', email: 'mesa@exemplo.test' } } });
    // O mesmo número escrito de outro jeito não é outro contato.
    expect((await mudar('mesa', { telefone: '21 90000 0000' })).aviso).toBeNull();
    // Pelo WhatsApp de quem aceitou receber: o aviso vai ao número antigo.
    expect((await mudar('horti', { telefone: '(21) 97777-0000' })).aviso?.saiu).toBe(true);
    expect(rede.saidas.map((x) => [x.por, x.para.slice(-9)])).toEqual([['qr', '900000000']]);
    // O aceite era daquele número, e não vale para o novo.
    expect((await ver('horti')).recebePor).toEqual({ quem: 'Marcos, por e-mail', onde: 'horti@exemplo.test' });

    rede.saidas = [];
    await q('update fornecedor set email = null where id = $1', [p.fornecedor.litoral]);
    expect((await mudar('litoral', { email: 'caio.novo@exemplo.test' })).aviso).toEqual({
      saiu: false, texto: 'Contato mudado. O aviso ao antigo não saiu: ele não tinha aceitado receber pelo WhatsApp da loja, e ele não tinha e-mail no cadastro. Ligue para ele.',
    });
    // Quem não tinha contato nenhum não tem a quem avisar.
    await q('update fornecedor set email = null, telefone = null where id = $1', [p.fornecedor.queijos]);
    expect((await mudar('queijos', { email: 'elcio@exemplo.test' })).aviso).toBeNull();
    expect(rede.saidas).toEqual([]);

    rede.noEmail = async () => rede.recusado(422);
    expect((await mudar('claro', { email: 'jonas.novo@exemplo.test' })).aviso).toEqual({ saiu: false, texto: 'Contato mudado. O aviso ao antigo não saiu. Ligue para ele.' });
    rede.noEmail = async () => rede.recusado(502);
    expect((await mudar('irmaos', { email: 'rute.nova@exemplo.test' })).aviso?.texto).toBe('Contato mudado. Não deu para saber se o aviso chegou ao antigo: ligue para ele.');
    expect([await contatoDe('claro'), await contatoDe('irmaos')].map((x) => x.email)).toEqual(['jonas.novo@exemplo.test', 'rute.nova@exemplo.test']);
  });

  it('o cadastro que mudou enquanto ela olhava volta com o de agora, sem pedir o PIN; dois toques juntos mudam uma vez e avisam uma vez', async () => {
    const { contato: { versao } } = await ver('mesa');
    await s.cadastro.update(T, p.fornecedor.mesa, { nome: 'Distribuidora Boa Mesa Ltda' } as any);
    await recusa(fazer('mudarContato', 'mesa', { versao, ...NOVO }), 'FORNECEDOR_MUDOU', { fornecedor: expect.objectContaining({ nome: 'Distribuidora Boa Mesa Ltda' }) });
    const g = await ver('mesa');
    const corpo = { versao: g.contato.versao, ...NOVO, pin: PIN };

    // As duas conferem o PIN e chegam juntas à linha do cadastro, presa por esta conexão (V72).
    const c = await bancada.pool.connect();
    try {
      await c.query('begin');
      await c.query('select 1 from fornecedor where id = $1 for update', [p.fornecedor.mesa]);
      const { pid } = (await c.query('select pg_backend_pid() as pid')).rows[0];
      const duas = Promise.allSettled([fazer('mudarContato', 'mesa', corpo), fazer('mudarContato', 'mesa', corpo)]);
      for (let vez = 0; ; vez++) {
        const [{ n }] = await q('select count(*)::int as n from pg_stat_activity a where $1 = any(pg_blocking_pids(a.pid)) or exists (select 1 from pg_stat_activity b where b.pid = any(pg_blocking_pids(a.pid)) and $1 = any(pg_blocking_pids(b.pid)))', [pid]);
        if (n >= 2) break;
        if (vez > 400) throw new Error(`só ${n} na fila`);
        await new Promise((r) => setTimeout(r, 25));
      }
      await c.query('commit');
      const feitas = await duas;
      expect(deram(feitas)).toEqual(['fez', 'fez']);
      expect(feitas.map((f) => !!(f as any).value.aviso).sort()).toEqual([false, true]);
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
    expect(rede.saidas).toHaveLength(1);
    expect((await acoes()).filter((a) => a === 'mudou_contato_do_fornecedor')).toHaveLength(1);
    await q('update fornecedor set nome = $2 where id = $1', [p.fornecedor.mesa, FORNECEDORES.mesa.nome]);
  });

  it('é a única porta: o formulário do cadastro não muda o telefone nem o e-mail, e com as compras desligadas nada disso vale', async () => {
    const id = p.fornecedor.mesa;
    const recusado = { response: { code: 'CONTATO_PELAS_COMPRAS' } };
    await expect(s.cadastro.update(T, id, { nome: 'Distribuidora Boa Mesa', telefone: '(21) 98888-1234' } as any)).rejects.toMatchObject(recusado);
    await expect(s.cadastro.update(T, id, { nome: 'Distribuidora Boa Mesa', email: 'outro@exemplo.test' } as any)).rejects.toMatchObject(recusado);
    await q('update fornecedor set email = null where id = $1', [id]);
    await expect(s.cadastro.update(T, id, { nome: 'Distribuidora Boa Mesa', email: 'outro@exemplo.test' } as any)).rejects.toMatchObject(recusado);
    // O que não muda o contato segue pelo formulário, com o telefone do jeito que ele o manda.
    await s.cadastro.update(T, id, { nome: 'Distribuidora Boa Mesa', telefone: '(21) 90000-0000', obs: 'Só até o meio-dia.' } as any);
    expect(await contatoDe('mesa')).toEqual({ contato: 'Sônia', telefone: '(21) 90000-0000', email: null });
    // O fornecedor novo nasce com o contato: quem confere é o primeiro pedido, que pede o PIN.
    const novo: any = await s.cadastro.create(T, { nome: 'Peixaria do Porto', telefone: '(21) 96666-0000', email: 'porto@exemplo.test' } as any);
    expect(novo).toMatchObject({ telefone: '(21) 96666-0000' });
    await q('delete from fornecedor where id = $1', [novo.id]);

    delete process.env.COMPRAS_PRONTAS;
    await s.cadastro.update(T, id, { nome: 'Distribuidora Boa Mesa', telefone: '(21) 98888-1234' } as any);
    expect(await contatoDe('mesa')).toMatchObject({ telefone: '(21) 98888-1234' });
  });

  // ─── O que a tela recebe ─────────────────────────────────────────────────

  it('as respostas que o roteiro de tela usa são as de verdade, e nenhuma traz valor em reais', async () => {
    const guardar = respostasDoRoteiro('fornecedores-respostas.json');
    const ditas: unknown[] = [];
    const doRoteiro = (nome: string, resposta: unknown) => {
      ditas.push(resposta);
      guardar(nome, resposta);
    };
    const recusado = (feito: Promise<unknown>) => feito.then(() => Promise.reject(new Error('não recusou')), (e: any) => ({ status: e.getStatus(), ...e.getResponse() }));
    doRoteiro('cadastro', await s.cadastro.findAll(T, {} as any));
    doRoteiro('lista', await listar());
    doRoteiro('lista · gerente', await listar(bruna));
    doRoteiro('lista · supervisão', await listar(ana));
    for (const c of DO_DESENHO) doRoteiro(`fornecedor · ${c}`, await ver(c));
    for (const c of ['horti', 'mesa'] as const) doRoteiro(`fornecedor · ${c} · gerente`, await ver(c, bruna));
    doRoteiro('fornecedor · litoral · supervisão', await ver('litoral', ana));
    await mais('horti', '2027-01-11T08:10', { loja: p.norte });
    doRoteiro('fornecedor · horti · todas as lojas', await ver('horti', renata, null));

    // A licença: pedida, guardada, e a outra pessoa que a guardou antes.
    const recado = await fazer('prepararRecado', 'litoral', { recado: 'licenca' });
    doRoteiro('recado · licença', recado);
    const pr = await previa(recado.id);
    doRoteiro('previa · licença', pr);
    doRoteiro('mandado · licença', await s.envios.mandar(renata, p.centro, comoATelaManda(pr), AGORA));
    doRoteiro('lista · licença pedida', await listar());
    doRoteiro('fornecedor · litoral · licença pedida', await ver('litoral'));
    const licenca = { licencaVista: null, numero: '3304557-901', validade: '2028-01-12', foto: fotoDeTeste(T) };
    doRoteiro('fornecedor · litoral · licença guardada', await fazer('guardarLicenca', 'litoral', licenca, renata, em('2027-01-12T09:10')));
    doRoteiro('recusa · a licença mudou', await recusado(fazer('guardarLicenca', 'litoral', { ...licenca, foto: fotoDeTeste(T) })));
    const { ficha } = await ver('irmaos');
    doRoteiro('fornecedor · irmaos · não é alimento', await fazer('mudarFicha', 'irmaos', { versao: ficha.versao, vende: 'outro', criterio: 'Entrega no domingo.' }));

    // Outra hora de entrega.
    const hora = await fazer('prepararRecado', 'horti', { recado: 'hora', pede: '07:00' });
    doRoteiro('recado · hora', hora);
    const daHora = await previa(hora.id);
    doRoteiro('previa · hora', daHora);
    doRoteiro('mandado · hora', await s.envios.mandar(renata, p.centro, comoATelaManda(daHora), AGORA));
    doRoteiro('fornecedor · horti · pediu outra hora', await ver('horti'));

    // O contato: o PIN, o errado, a troca avisada, a que não deu para avisar, e o cadastro que mudou no meio.
    const { contato: { versao } } = await ver('mesa');
    doRoteiro('recusa · falta o PIN', await recusado(fazer('mudarContato', 'mesa', { versao, ...NOVO })));
    doRoteiro('recusa · PIN errado', await recusado(fazer('mudarContato', 'mesa', { versao, ...NOVO, pin: '999999' })));
    doRoteiro('contato · mudado', await fazer('mudarContato', 'mesa', { versao, ...NOVO, pin: PIN }));
    doRoteiro('recusa · o cadastro mudou', await recusado(fazer('mudarContato', 'mesa', { versao, ...NOVO, nome: 'Outra pessoa' })));
    await q('update fornecedor set email = null where id = $1', [p.fornecedor.claro]);
    const claro = await ver('claro');
    doRoteiro('contato · sem aviso', await fazer('mudarContato', 'claro', { versao: claro.contato.versao, nome: 'Jonas', email: 'jonas.novo@exemplo.test', telefone: '(21) 90000-0000', pin: PIN }));

    expect(semSorteio(JSON.stringify(ditas))).not.toMatch(/R\$|entavos":\s*\d/);
  });
});

descrever('o contato, com a conferência das contas ligada (Postgres)', () => {
  const c = montarContas('contato');
  const { q } = c;
  const antes = { compras: process.env.COMPRAS_PRONTAS, resend: process.env.RESEND_API_KEY };
  const rede = new RedeDeMentira();
  const s = montarOsServicos(c.db, rede, undefined, { recebe: c.recebe });
  let e: EmpresaDeTeste;
  let mesa = '';

  beforeAll(async () => {
    await c.subir();
    await c.aplicar(['461_calendario_da_loja.sql', '470_pulso_eventos_e_clima.sql', '623_pedido_pronto_e_precos.sql']);
    await repetirNaCorridaDeCatalogo(() => c.pool.query(aParteDaNuvem()));
    // A loja daqui não tem WhatsApp: da tabela dos modelos, só o que a consulta do canal lê.
    await c.pool.query('create table if not exists whatsapp_template (tenant_id uuid, nome text, idioma text, status text)');
    process.env.COMPRAS_PRONTAS = '1';
    process.env.RESEND_API_KEY = 're_de_mentira';
    e = await c.novaEmpresa();
    await q(`update colaborador set email = 'paulo@loja.test' where id = $1`, [e.paulo.colaboradorId]);
    mesa = await c.fornecedor(e, { nome: 'Distribuidora Boa Mesa', cnpj: cnpjDeTeste(81), telefone: '(21) 90000-0000', email: 'mesa@exemplo.test' });
    // A volta da rotina tira o retrato do cadastro: é por ele que se confirma uma cobrança.
    await c.volta.volta(e.t);
  });
  afterAll(async () => {
    for (const [k, v] of [['COMPRAS_PRONTAS', antes.compras], ['RESEND_API_KEY', antes.resend]] as const)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await c.descer();
  });
  beforeEach(() => {
    rede.saidas = [];
    jest.spyOn(global, 'fetch').mockImplementation(rede.fetch as any);
    calarOLog();
  });
  afterEach(() => jest.restoreAllMocks());

  const ver = (): Promise<FornecedorNaGaveta> => s.fornecedores.ver(e.paulo, e.centro, mesa, AGORA);
  const mudar = async (novo: Partial<typeof NOVO>, pin: string | undefined = PIN_DAS_CONTAS) => {
    const { contato: k } = await ver();
    return s.fornecedores.mudarContato(e.paulo, e.centro, mesa, { versao: k.versao, nome: k.nome ?? '', email: k.email ?? '', telefone: k.telefone ?? '', ...novo, ...(pin ? { pin } : {}) }, AGORA);
  };
  const vale = async () => (await q('select telefone, email from fornecedor_recebe where fornecedor_id = $1', [mesa]))[0];
  const historia = () => q(`select mudancas, quem_nome, perfil from fornecedor_recebe_historico where fornecedor_id = $1 and o_que = 'contato' order by criado_em, id`, [mesa]);

  it('"Como ele recebe" e o formulário mandam para a mesma porta, e o gerente deixa de ver o botão', async () => {
    const aberta: any = await c.recebe.ver(e.paulo, mesa, e.centro);
    const corpo = { versao: aberta.versao, telefone: '(21) 98888-1234', email: 'mesa@exemplo.test', pin: PIN_DAS_CONTAS };
    await recusa(c.recebe.mudarContato(e.paulo, mesa, corpo, e.centro), 'CONTATO_PELAS_COMPRAS');
    await recusa(c.fornecedores.update(e.t, mesa, { nome: 'Distribuidora Boa Mesa', telefone: '(21) 98888-1234' } as any), 'CONTATO_PELAS_COMPRAS');
    // O CNPJ continua com o PIN de lá.
    await recusa(c.fornecedores.update(e.t, mesa, { nome: 'Distribuidora Boa Mesa', cnpj: cnpjDeTeste(82) } as any), 'FORNECEDOR_PEDE_PIN');
    expect(aberta.acoes).toContain('contato');
    expect(((await c.recebe.ver(e.gerson, mesa, e.centro)) as any).acoes).not.toContain('contato');
    expect([await vale(), await historia()]).toEqual([{ telefone: '(21) 90000-0000', email: 'mesa@exemplo.test' }, []]);
  });

  it('o contato novo passa a valer para conferir uma cobrança, e a história guarda o de antes', async () => {
    const { aviso, fornecedor } = await mudar(NOVO);
    expect(aviso?.saiu).toBe(true);
    expect(fornecedor.contato).toMatchObject({ nome: NOVO.nome, email: NOVO.email, telefone: NOVO.telefone });
    expect(await vale()).toEqual({ telefone: NOVO.telefone, email: NOVO.email });
    expect(rede.saidas.map((x) => x.para)).toEqual(['mesa@exemplo.test']);
    expect(await historia()).toEqual([
      { mudancas: [{ campo: 'telefone', de: '(21) 90000-0000', para: NOVO.telefone }, { campo: 'email', de: 'mesa@exemplo.test', para: NOVO.email }], quem_nome: 'Paulo', perfil: 'presidente' },
    ]);
    expect(((await c.recebe.ver(e.paulo, mesa, e.centro)) as any).semPin ?? []).toEqual([]);
  });

  it('o que mudou por fora não vale até alguém confirmar: confirmar pede o PIN, e quem recebe o aviso é o contato que valia', async () => {
    // O servidor da loja, ou uma versão antiga dele, gravou outro e-mail no cadastro.
    await q(`update fornecedor set email = 'de-fora@exemplo.test' where id = $1`, [mesa]);
    expect(await vale()).toMatchObject({ email: NOVO.email });
    const { contato } = await ver();
    expect(contato.email).toBe('de-fora@exemplo.test');
    // Salvar o que está na tela já é mudar o que vale.
    await recusa(mudar({}, ''), 'FALTA_PIN');
    const { aviso } = await mudar({});
    expect(aviso?.saiu).toBe(true);
    expect(rede.saidas.map((x) => x.para)).toEqual([NOVO.email]);
    expect(await vale()).toMatchObject({ email: 'de-fora@exemplo.test' });
    expect((await historia()).pop()).toMatchObject({ mudancas: [{ campo: 'email', de: NOVO.email, para: 'de-fora@exemplo.test' }] });
    // E de novo, sem nada a mudar: não pede o PIN nem avisa.
    rede.saidas = [];
    expect((await mudar({}, '')).aviso).toBeNull();
    expect(rede.saidas).toEqual([]);
  });

  it('com as compras desligadas, a porta de "Como ele recebe" continua como era', async () => {
    delete process.env.COMPRAS_PRONTAS;
    try {
      const aberta: any = await c.recebe.ver(e.paulo, mesa, e.centro);
      await c.recebe.mudarContato(e.paulo, mesa, { versao: aberta.versao, telefone: '(21) 95555-0000', email: 'mesa@exemplo.test', pin: PIN_DAS_CONTAS }, e.centro);
      expect(await vale()).toEqual({ telefone: '(21) 95555-0000', email: 'mesa@exemplo.test' });
      await recusa(c.fornecedores.update(e.t, mesa, { nome: 'Distribuidora Boa Mesa', telefone: '(21) 94444-0000' } as any), 'FORNECEDOR_PEDE_PIN');
    } finally {
      process.env.COMPRAS_PRONTAS = '1';
    }
  });
});

it('o dia do desenho é o das constantes', () => {
  expect(AGORA.toISOString().slice(0, 10)).toBe(HOJE);
});
