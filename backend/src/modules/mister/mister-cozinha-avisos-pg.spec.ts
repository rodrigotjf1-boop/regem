import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { perfilPadrao } from '../../auth/permissoes';
import { relogioDaLoja } from '../cozinha/cozinha-contas';
import { SO_O_RELOGIO, URL_PG } from '../seguranca-alimentos/banco-dos-alimentos.teste-spec';
import { cenarioDoCaso } from '../seguranca-alimentos/caso-do-desenho.teste-spec';
import { gravarAEquipe, type CenarioDaCozinha } from '../seguranca-alimentos/equipe-da-cozinha.teste-spec';
import { linha } from '../seguranca-alimentos/lista-da-anvisa.teste-spec';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { AVISOS_DA_COZINHA, saiuDosAvisosDaCozinha } from './mister-avisos-cozinha';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterCozinhaAvisosService } from './mister-cozinha-avisos.service';
import { AGORA, BancoDaConversa, HOJE, montarAConversa, titulos, type Conversa, type Dita } from './mister-cozinha-banco.teste-spec';
import { provaDosToques } from './mister-cozinha-toques.teste-spec';
import { MisterParaVoceService } from './mister-para-voce.service';
import { MisterPreferenciaService } from './mister-preferencia.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DA COZINHA E DOS ALIMENTOS pelo Mister (fase S5), contra o Postgres de verdade: a leitura, a volta dos avisos, a escolha de quem
// recebe e a caixa "Para você" são as de verdade; de mentira, só o WhatsApp e o site da Anvisa. O que cada aviso diz e quando sai está, um a
// um, nas specs sem banco (`mister-cozinha-avisos-*.spec.ts`). Tudo inventado.
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-cozinha-avisos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const AMBIENTE: Readonly<Record<string, string>> = { SEGURANCA_DOS_ALIMENTOS: '1', SAUDE_E_SEGURANCA: '1', MISTER_AVISOS_LIGADOS: '1', JWT_SECRET: 'segredo-de-teste-dos-avisos-da-cozinha' };
const APAGADAS = ['EDGE_MODE', 'APP_URL'];
const relogio = relogioDaLoja('America/Sao_Paulo');
const as = (hora: string, dia = HOJE): Date => new Date(relogio.instante(dia, hora));

descrever('os avisos da cozinha pelo Mister (Postgres)', () => {
  const banco = new BancoDaConversa();
  const antes: Record<string, string | undefined> = {};
  let c: Conversa;
  let quem: CenarioDaCozinha;
  /** Gil é o gerente da Loja Centro, e Nara, o da Loja Norte; Paula vê as duas. */
  let gil: AuthUser;
  let nara: AuthUser;
  let paula: AuthUser;
  let config: MisterAvisosConfigService;
  let avisos: MisterAvisosService;
  /** As mesmas peças, com todas as fontes de aviso. */
  let inteiro: MisterAvisosService;
  let paraVoce: MisterParaVoceService;
  const donos = new Map<string, string>();

  beforeAll(async () => {
    for (const k of [...Object.keys(AMBIENTE), ...APAGADAS]) antes[k] = process.env[k];
    for (const k of APAGADAS) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    await banco.montar();
    // O que as outras fontes de aviso leem, para a volta inteira.
    for (const nome of ['447_mister_jeito', '452_mister_vigia', '468_mister_desligamento']) await (banco as any).aplicar(nome);
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: AGORA });
  });
  afterAll(async () => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await banco.desmontar();
  });
  beforeEach(async () => {
    jest.setSystemTime(AGORA);
    process.env.SEGURANCA_DOS_ALIMENTOS = '1';
    await banco.limpar();
    c = montarAConversa(banco);
    (c.paraAvisar as any).log = { warn: () => undefined };
    quem = await gravarAEquipe(banco);
    [gil, nara, paula] = [quem.gerente, quem.gerenteDoNorte, quem.presidente];
    donos.clear();
    for (const u of [gil, nara, paula]) await liga(u);
    // O aviso da regra nova sairia junto com o de cada teste: a Loja Norte só está em São Paulo no teste dela.
    await noEstado('RJ');

    const { db, auditoria } = banco;
    config = new MisterAvisosConfigService(db, auditoria);
    const fonte = new MisterCozinhaAvisosService(db, c.moduleRef);
    (fonte as any).logger = { warn: () => undefined, error: () => undefined };
    /** Só a cozinha: as outras fontes têm as specs delas. */
    class SoDaCozinha extends MisterAvisosService {
      override situacoes(soEmpresas?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
        return fonte.situacoes(soEmpresas, agora);
      }
    }
    // A cozinha é a peça 22 do construtor dos avisos, a contar do zero; o que vem depois dela fica de fora.
    const primeiras = [db, config, c.numero, c.modulos, undefined, undefined, c.entrada, c.propostas];
    const pecas = [...primeiras, ...Array(22 - primeiras.length).fill(undefined), fonte];
    avisos = new (SoDaCozinha as any)(...pecas);
    inteiro = new (MisterAvisosService as any)(...pecas);
    paraVoce = new (MisterParaVoceService as any)(db, c.ferramentas, new MisterPreferenciaService(db), avisos, config, {}, c.propostas, c.entrada, c.numero, auditoria, {});
  });

  // ── quem é quem ──
  const liga = async (u: AuthUser): Promise<void> => void donos.set(await c.liga(u), String(u.nome).split(' ')[0]);
  const noEstado = (uf: string): Promise<unknown> => banco.q(`update fiscal_config set uf = $2 where unidade_id = $1`, [banco.norte.id, uf]);
  const perfil = async (u: AuthUser, areas: Record<string, unknown>): Promise<void> => {
    const id = await banco.novo('perfil_acesso', { tenant_id: u.tenantId, nome: `Perfil de ${u.nome}`, nivel: 'gerente', permissoes: JSON.stringify({ ...perfilPadrao('gerente').permissoes, ...areas }) });
    await banco.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [u.colaboradorId, id]);
  };

  // ── a volta ──
  /** Uma volta dos avisos naquele instante. O que nasceu nela fica com a hora do relógio parado: a que o banco põe é a de verdade. */
  const rodar = async (agora: Date, o: { empresas?: string[]; de?: MisterAvisosService; semConversar?: boolean } = {}): Promise<Dita[]> => {
    const empresas = o.empresas ?? [banco.T];
    jest.setSystemTime(agora);
    if (!o.semConversar) await banco.q(`update mister_vinculo set ultima_entrada_em = $2 where tenant_id = any($1::uuid[])`, [empresas, agora]);
    const jaHavia = (await banco.q(`select id::text as id from mister_aviso where tenant_id = any($1::uuid[])`, [empresas])).map((x) => x.id);
    const n = c.ditas.length;
    await (o.de ?? avisos).volta(empresas, agora);
    await banco.q(`update mister_aviso set aberto_em = $2 where tenant_id = any($1::uuid[]) and not (id = any($3::uuid[]))`, [empresas, agora, jaHavia]);
    return c.ditas.slice(n);
  };
  const aQuem = (l: readonly Dita[]): string[] => l.map((d) => donos.get(d.para) ?? d.para).sort();
  /** "Gil: a primeira linha da mensagem". */
  const primeiras = (l: readonly Dita[]): string[] => l.map((d) => `${donos.get(d.para) ?? d.para}: ${d.texto.split('\n')[0]}`).sort();
  const volta = async (agora: Date, o: Parameters<typeof rodar>[1] = {}): Promise<string[]> => primeiras(await rodar(agora, o));
  const avisosDe = (t = banco.T): Promise<any[]> =>
    banco.q(`select id::text as id, unidade_id::text as loja, tipo, chave, titulo, detalhe, situacao, dados, entregas from mister_aviso where tenant_id = $1 order by aberto_em, tipo, titulo`, [t]);
  const situacoes = async (): Promise<string[]> => (await avisosDe()).map((a) => a.situacao);
  /** Quem devia receber e não recebeu, com o motivo. */
  const naoFoi = async (): Promise<string[]> => (await avisosDe()).flatMap((a) => a.entregas.filter((e: any) => !e.ok).map((e: any) => `${e.destino}: ${e.motivo}`));

  // ── a loja ──
  const mede = async (aparelho: string, hora: string, valor: number, o: { por?: AuthUser; loja?: { id: string }; dia?: string } = {}): Promise<void> => {
    const loja = (o.loja ?? banco.centro).id;
    await banco.novo('cozinha_medida', {
      id: randomUUID(), tenant_id: banco.T, unidade_id: loja, aparelho_id: aparelho, valor, limite: 5, fora: valor > 5, medido_em: as(hora, o.dia).toISOString(), origem: 'tela',
      por: o.por?.colaboradorId ?? null, por_nome: o.por?.nome ?? 'Téo',
    });
    c.paraAvisar.aoMedir({ tenantId: banco.T, unidadeId: loja });
  };
  const RECOLHIDO = '⚠️ A Anvisa mandou recolher: pimenta-do-reino moída Sabor da Serra.';
  const MOLHOS = 'Gil: 🌡️ Loja Centro · A geladeira dos molhos deu 8,4 °C às 10:04.';
  const DE_NOVO = 'Gil: 🔔 Lembrete: Loja Centro · Está na hora de medir de novo a geladeira dos molhos.';
  /** O cliente escreveu às 10:12 sobre o pedido 4821, das 20:14 da véspera. */
  const passouMal = async (): Promise<string> => {
    const cenario = cenarioDoCaso(banco);
    const pratos = await cenario.preparar();
    const pedido = await cenario.pedido({ em: '2026-12-21T23:14:00Z', itens: [[pratos.bacon, 'X-bacon especial', 1], [pratos.batata, 'Batata com queijo', 1]] });
    return cenario.caso({ em: '2026-12-22T13:12:00Z', pedidoId: pedido.id, cliente: 'Cliente Inventado' });
  };
  /** O Atendimento chamou esta pessoa pelo WhatsApp. */
  const foiChamado = (caso: string, u: AuthUser, hora = '10:12'): Promise<string> =>
    banco.novo('aviso_gestor_whatsapp', { id: randomUUID(), tenant_id: banco.T, chamado_id: caso, colaborador_id: u.colaboradorId, telefone: c.telefoneDe(u), tipo: 'ninguem_pegou', enviado_em: as(hora).toISOString() });
  const compraram = async (): Promise<void> => {
    await banco.estoqueDoDesenho();
    await c.chegaALista(linha({ dia: '12/21/2026 00:00:00' }));
  };

  it('a medida fora da faixa vai ao gerente da loja, lembra na hora de medir de novo e fecha sem dizer nada quando volta à faixa', async () => {
    const molhos = await c.equipamento('Geladeira dos molhos', 'frio', 5, { medidas: [['10:04', 8.4, true]] });
    const [dita, ...resto] = await rodar(as('10:05'));
    expect([aQuem([dita]), resto]).toEqual([['Gil'], []]);
    expect(dita).toMatchObject({ texto: expect.stringContaining('Peço outra medida às 10:34.') });
    expect([dita.texto.split('\n')[0], dita.botoes]).toEqual([MOLHOS.replace('Gil: ', ''), undefined]);
    // A mesma leitura outra vez não repete o aviso.
    for (const hora of ['10:06', '10:33']) expect([hora, await volta(as(hora))]).toEqual([hora, []]);
    expect(await volta(as('10:34'))).toEqual([DE_NOVO]);
    expect(await volta(as('10:40'))).toEqual([]);
    await mede(molhos, '10:41', 4.2);
    expect(await volta(as('10:42'))).toEqual([]);
    const [aviso] = await avisosDe();
    expect(aviso).toMatchObject({ loja: banco.centro.id, tipo: 'cozinha_medida', situacao: 'resolvido', dados: { fechou: 'resolvido', marco: 'denovo' } });
    // Nenhum pedido de resposta fica preso ao aviso: a medida se manda na conversa.
    expect(await c.pedidos()).toEqual([]);
  });

  it('quem mediu não recebe a notícia que já tem, nem o presidente no lugar dele; na hora de medir de novo, recebe', async () => {
    const molhos = await c.equipamento('Geladeira dos molhos', 'frio', 5);
    await mede(molhos, '10:04', 8.4, { por: gil });
    expect(await volta(as('10:05'))).toEqual([]);
    expect(await naoFoi()).toEqual(['gerente: ja_sabia']);
    expect(await volta(as('10:34'))).toEqual([DE_NOVO]);
  });

  it('a hora que ninguém mediu: cada gerente ouve a da loja dele; com o servidor da loja parado, nada sai até ele voltar', async () => {
    await c.equipamento('Freezer da batata', 'gelo', -18);
    await c.equipamento('Geladeira do balcão', 'frio', 5, { loja: banco.norte });
    const servidor = await banco.novo('equipamento', { tenant_id: banco.T, unidade_id: banco.centro.id, tipo: 'servidor_local', nome: 'Servidor da loja', token: `srv-${randomUUID()}` });
    await banco.q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values ($1, $2, $3, now() - interval '40 minutes')`, [servidor, banco.T, banco.centro.id]);
    expect(await volta(as('10:39'))).toEqual([]);
    expect(await volta(as('10:41'))).toEqual(['Nara: 🌡️ Loja Norte · Ninguém mediu a geladeira do balcão às 10:00.']);
    await banco.q(`update edge_status set recebido_em = now() where equipamento_id = $1`, [servidor]);
    expect(await volta(as('10:47'))).toEqual(['Gil: 🌡️ Loja Centro · Ninguém mediu o freezer da batata às 10:00.']);
  });

  it('o produto recolhido: o presidente e o gerente da loja que comprou, com quem responde pela cozinha no botão', async () => {
    await compraram();
    const ditas = await rodar(as('10:45'));
    expect(primeiras(ditas)).toEqual([`Gil: ${RECOLHIDO}`, `Paula: ${RECOLHIDO}`]);
    for (const d of ditas) {
      expect(d.texto).toContain('Comprado em 10/11 e 08/12, na Loja Centro.');
      expect(titulos(d)).toEqual(['Pedir para Marina', 'Ver os pratos']);
    }
    expect(await volta(as('10:46'))).toEqual([]);
    // Alguém conferiu: o lote é outro, e o aviso sai da lista sem outra mensagem.
    const [r] = await banco.q(`select id::text as id from alimentos_recolhido where tenant_id = $1`, [banco.T]);
    const gaveta = await c.alimentos.recolhidos.abrir(gil, banco.centro.id, r.id);
    await c.alimentos.recolhidos.conferir(gil, banco.centro.id, r.id, { resposta: 'outro', lote: 'CF-1', versao: gaveta.versao, pedido: randomUUID() } as any);
    expect([await volta(as('11:05')), await situacoes()]).toEqual([[], ['resolvido']]);
  });

  it('quem não abre a tela do assunto não recebe o aviso dele, e sem gerente que possa ver ele vai ao presidente uma vez só', async () => {
    await perfil(gil, { checklist: false, estoque: { ver: false, criar: false, editar: false, excluir: false } });
    await c.equipamento('Geladeira dos molhos', 'frio', 5, { medidas: [['10:04', 8.4, true]] });
    await compraram();
    expect(await volta(as('10:05'))).toEqual([`Paula: ${RECOLHIDO}`, MOLHOS.replace('Gil', 'Paula')]);
  });

  it('o cliente que passou mal: quem o Atendimento já chamou não recebe outra vez, e nada diz quem estava na cozinha', async () => {
    const cenario = cenarioDoCaso(banco);
    const caso = await passouMal();
    for (const nome of ['Ana Cozinha', 'Téo Cozinha']) await cenario.naEscala(nome, 'Chapeiro', { mexe: true, dia: '2026-12-21' });
    await foiChamado(caso, gil);
    expect(await volta(as('10:13'))).toEqual([]);
    const [dita, ...resto] = await rodar(as('10:14'));
    expect([aQuem([dita]), resto]).toEqual([['Paula'], []]);
    expect(dita.texto).toMatch(/^🔴 Loja Centro · Um cliente escreveu que passou mal depois do pedido 4821 \(Regem\), de ontem\./);
    expect(titulos(dita)).toEqual(['Ver o que juntei', 'Tirar de venda']);
    expect(await naoFoi()).toEqual(['gerente: ja_sabia']);
    expect(JSON.stringify([c.ditas, await avisosDe()])).not.toMatch(/Ana Cozinha|Téo Cozinha|Cliente Inventado|5521900000037/);

    // Mais um cliente, com o mesmo prato: agora é outra notícia, e vai a todos.
    const outro = await cenario.pedido({ em: '2026-12-21T23:40:00Z', numero: 4830, telefone: '5521900000082', itens: [[(await banco.q(`select produto_id::text as id from comanda_item where descricao = 'X-bacon especial' and tenant_id = $1`, [banco.T]))[0].id, 'X-bacon especial', 1]] });
    const segundo = await cenario.caso({ em: '2026-12-22T13:31:00Z', pedidoId: outro.id, telefone: '5521900000082' });
    expect(await volta(as('10:34'))).toEqual(['Gil', 'Paula'].map((n) => `${n}: 🔴 Loja Centro · Duas pessoas passaram mal: trate como surto.`));
    // Os dois casos fechados: o aviso sai da lista calado, e quem toca nele depois lê onde está.
    await banco.q(`update atendimento_chamado set status = 'resolvido' where id = any($1::uuid[])`, [[caso, segundo]]);
    expect([await volta(as('10:55')), new Set(await situacoes())]).toEqual([[], new Set(['resolvido'])]);
  });

  it('a regra nova do estado vai só ao presidente, da loja onde ela vale, com o que falta e sem o nome de ninguém', async () => {
    await noEstado('SP');
    expect(await volta(as('08:59'))).toEqual([]);
    const [dita, ...resto] = await rodar(as('09:00'));
    expect([aQuem([dita]), resto]).toEqual([['Paula'], []]);
    expect(dita.texto).toMatch(/^📋 A regra nova de São Paulo começa em 01\/02\.\n\nFaltam 41 dias, e na Loja Norte faltam \d coisas:\n• /);
    expect(titulos(dita)).toEqual(['Ver os rascunhos', 'Me lembre na quinta']);
    expect(dita.texto).not.toMatch(/Diego|Luana|Igor|Bruna|Sofia|Caíque/);
    expect(await volta(as('09:01'))).toEqual([]);
    // Só fala de novo na etapa seguinte: 30 dias antes.
    expect(await volta(as('09:00', '2027-01-01'))).toEqual([]);
    expect(await volta(as('09:00', '2027-01-02'))).toEqual(['Paula: 🔔 Lembrete: A regra nova de São Paulo começa em 01/02.']);
  });

  it('a etiqueta com prazo a mais, uma por semana, e o prato sem informação nos outros dias, aos gerentes', async () => {
    await noEstado('SP');
    const ficha = (nome: string, dias: number) => banco.novo('ficha_tecnica', { tenant_id: banco.T, nome, validade_dias: dias, etiqueta: JSON.stringify({ tipo: 'pronta' }) });
    await ficha('Arroz cozido', 5);
    await ficha('Feijão pronto', 4);
    await banco.produto('Molho picante');
    const informado = await banco.produto('X-salada');
    await banco.q(`update produto set alergenos_ajuste = $2, alcool = 'nao', cru = false where id = $1`, [informado, JSON.stringify({ conferido: true, contem: ['Leite'], podeConter: [] })]);
    const doCadastro = (l: Dita[]) => l.filter((x) => x.texto.startsWith('🏷️'));
    expect(doCadastro(await rodar(as('10:59')))).toEqual([]);
    // No Rio, os 5 dias da geladeira valem; em São Paulo, passam a ser 3: quem ouve é a gerente de lá.
    const [daEtiqueta, ...resto] = doCadastro(await rodar(as('11:00')));
    expect([aQuem([daEtiqueta]), resto]).toEqual([['Nara'], []]);
    expect(daEtiqueta.texto.split('\n')).toEqual([
      '🏷️ A etiqueta de "Arroz cozido" sai com 5 dias.', '', 'O máximo de São Paulo para comida pronta passa a ser de 3 dias em 01/02/2027.', 'Outra etiqueta também passa do máximo.',
      'Mudo o prazo para 3 dias nas próximas etiquetas, em todas as lojas? As que já estão coladas não mudam sozinhas.',
    ]);
    expect(titulos(daEtiqueta)).toEqual(['Mudar para 3 dias', 'Ver os outros']);
    expect(doCadastro(await rodar(as('15:00')))).toEqual([]);
    expect(primeiras(doCadastro(await rodar(as('11:00', '2026-12-23'))))).toEqual(['Gil', 'Nara'].map((n) => `${n}: 🏷️ Falta informar o que tem em "Molho picante".`));
  });

  it('uma empresa não recebe o que é da outra, e cada uma tem o aviso dela', async () => {
    const { T2 } = banco;
    const daOutra = await banco.loja(T2, 'Loja da vizinha');
    const vera = await banco.usuario(T2, 'Vera Vizinha', 'gerente', daOutra);
    await liga(vera);
    await c.equipamento('Geladeira dos molhos', 'frio', 5, { medidas: [['10:04', 8.4, true]] });
    await c.equipamento('Câmara fria', 'frio', 5, { t: T2, loja: daOutra, medidas: [['10:04', 9.1, true]] });
    expect(await volta(as('10:05'), { empresas: [banco.T, T2] })).toEqual([MOLHOS, 'Vera: 🌡️ A câmara fria deu 9,1 °C às 10:04.']);
    expect((await avisosDe(T2)).map((a) => a.loja)).toEqual([daOutra.id]);
  });

  it('com a peça desligada nada é lido, e o aviso aberto fecha calado; na tela, os cinco somem', async () => {
    await c.equipamento('Geladeira dos molhos', 'frio', 5, { medidas: [['10:04', 8.4, true]] });
    const naTela = async (): Promise<string[]> => (await config.daTela(banco.T)).avisos.map((a) => a.tipo).filter((t) => (AVISOS_DA_COZINHA as readonly string[]).includes(t));
    expect([await volta(as('10:05')), await naTela()]).toEqual([[MOLHOS], [...AVISOS_DA_COZINHA]]);
    delete process.env.SEGURANCA_DOS_ALIMENTOS;
    const ler = jest.spyOn(c.paraAvisar, 'empresas');
    expect([await volta(as('10:34')), await situacoes(), await naTela(), ler.mock.calls]).toEqual([[], ['resolvido'], [], []]);
  });

  it('em Mister › Avisos e relatórios nascem ligados; o presidente muda e desliga, e destino fora do presidente e do gerente o servidor recusa', async () => {
    const daTela = async (tipo: string) => (await config.daTela(banco.T)).avisos.find((a) => a.tipo === tipo) as any;
    for (const tipo of AVISOS_DA_COZINHA) expect([tipo, await daTela(tipo)]).toEqual([tipo, expect.objectContaining({ obrigatorio: false, destinosAceitos: ['presidente', 'gerente'], regra: expect.objectContaining({ ligado: true, escalaMin: null }) })]);
    const regra = (mais: any) => config.salvar(paula, { regras: [{ tipo: 'cozinha_medida', ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], parametro: null, ...mais }] });
    for (const x of [{ destinos: ['kds'] }, { destinos: ['tela'] }, { escalaMin: 15, escalaPara: ['presidente'] }]) await expect(regra(x)).rejects.toMatchObject({ status: 400 });
    await c.equipamento('Geladeira dos molhos', 'frio', 5, { medidas: [['10:04', 8.4, true]] });
    await regra({ destinos: ['presidente', 'gerente'] });
    expect(await volta(as('10:05'))).toEqual([MOLHOS, MOLHOS.replace('Gil', 'Paula')]);
    await regra({ ligado: false });
    expect([await volta(as('10:34')), await situacoes()]).toEqual([[], ['resolvido']]);
  });

  it('o que não deu para ler fica como estava: não fecha, não repete e não derruba o resto; de volta, segue de onde parou', async () => {
    await passouMal();
    await c.equipamento('Geladeira dos molhos', 'frio', 5, { medidas: [['10:04', 8.4, true]] });
    expect(await volta(as('10:14'))).toHaveLength(3);
    const lidos = async () => (await avisosDe()).map((a) => [a.situacao, a.titulo, a.entregas.length]);
    const como = await lidos();
    const cai = (metodo: 'cozinhas' | 'casos' | 'empresas') => jest.spyOn(c.paraAvisar, metodo).mockRejectedValueOnce(new Error('o banco não respondeu'));
    cai('cozinhas');
    expect([await volta(as('10:35')), await lidos()]).toEqual([[], como]);
    cai('casos');
    expect(await volta(as('10:36'))).toEqual([DE_NOVO]);
    cai('empresas');
    expect([await volta(as('10:37')), await situacoes()]).toEqual([[], ['aberto', 'aberto']]);
    expect(await volta(as('10:38'))).toEqual([]);
  });

  it('o recolhido que ninguém conferiu continua o mesmo aviso meses depois', async () => {
    await compraram();
    expect(await volta(as('10:45'))).toHaveLength(2);
    const [{ id }] = await avisosDe();
    for (const dia of ['2027-03-01', '2027-06-10']) {
      expect([dia, (await volta(as('09:30', dia))).filter((x) => x.includes('Anvisa'))]).toEqual([dia, []]);
      expect((await avisosDe()).filter((a) => a.tipo === 'cozinha_recolhido').map((a) => [a.id, a.situacao])).toEqual([[id, 'aberto']]);
    }
  });

  it('fora das 24 horas do WhatsApp vai o modelo, e o toque traz o texto inteiro a quem ainda pode ver', async () => {
    const molhos = await c.equipamento('Geladeira dos molhos', 'frio', 5, { medidas: [['10:04', 8.4, true]] });
    await banco.q(`update mister_vinculo set ultima_entrada_em = '2026-12-01' where tenant_id = $1`, [banco.T]);
    const saiu = await rodar(as('10:05'), { semConversar: true });
    expect(saiu.map((d) => [donos.get(d.para), d.texto])).toEqual([['Gil', 'Loja Centro · A geladeira dos molhos deu 8,4 °C às 10:04']]);
    const [a] = await avisosDe();
    const toca = async (u: AuthUser): Promise<[boolean, string[]]> => {
      const n = c.ditas.length;
      const achou = await avisos.mostrarPeloToque(a.id, {
        telefone: c.telefoneDe(u), vinculos: [{ tenantId: u.tenantId, colaboradorId: u.colaboradorId, unidadeId: u.unidadeId ?? null, nivel: u.categoria as any, empresa: 'Exemplo' }], wamid: null,
      } as any);
      return [achou, c.ditas.slice(n).map((d) => d.texto)];
    };
    expect(await toca(gil)).toEqual([true, [expect.stringMatching(/^🌡️ Loja Centro · A geladeira dos molhos deu 8,4 °C às 10:04\.\n\nTem de ficar: até 5 °C\./)]]);
    expect(await toca(nara)).toEqual([false, []]);
    // Perdeu a tela do assunto depois da mensagem: o toque já não mostra nada.
    await perfil(gil, { checklist: false });
    expect(await toca(gil)).toEqual([false, []]);
    await banco.q(`update colaborador set perfil_acesso_id = null where id = $1`, [gil.colaboradorId]);
    // De volta à faixa, quem toca lê que saiu da lista, e não que foi "resolvido".
    await mede(molhos, '10:20', 4);
    await rodar(as('10:21'));
    expect(await toca(gil)).toEqual([true, [saiuDosAvisosDaCozinha(a)]]);
  });

  it('em "Para você", cada um vê o que é dele, com a área e o que acontece sem resposta', async () => {
    await c.equipamento('Geladeira dos molhos', 'frio', 5, { medidas: [['10:04', 8.4, true]] });
    await compraram();
    await rodar(as('10:45'));
    const cartoes = async (u: AuthUser) => (await paraVoce.daTela(u, {})).itens as any[];
    const doGil = await cartoes(gil);
    expect(doGil.map((x) => [x.titulo, x.area, x.obrigatorio, x.semResposta]).sort()).toEqual([
      [RECOLHIDO.slice(3, -1), 'Segurança dos alimentos', false, 'o que sobrou continua esperando a conferência do lote'],
      ['Loja Centro · Está na hora de medir de novo a geladeira dos molhos', 'Segurança dos alimentos', false, 'continua aberto até uma medida voltar à faixa'],
    ]);
    expect(await cartoes(nara)).toEqual([]);
    expect((await cartoes(paula)).map((x) => [x.titulo, x.loja, x.situacao])).toEqual([[RECOLHIDO.slice(3, -1), 'Loja Centro', 'espera']]);
  });

  it('está ligado na volta de verdade, com as outras fontes', async () => {
    await c.equipamento('Geladeira dos molhos', 'frio', 5, { medidas: [['10:04', 8.4, true]] });
    const daqui = (await inteiro.situacoes([banco.T], as('10:05'))).filter((s) => (AVISOS_DA_COZINHA as readonly string[]).includes(s.tipo));
    expect(daqui).toEqual([expect.objectContaining({ tenantId: banco.T, unidadeId: banco.centro.id, tipo: 'cozinha_medida' })]);
  });

  provaDosToques(() => ({ banco, c, quem, avisos, paraVoce, rodar, avisosDe, perfil, noEstado, as }));
});
