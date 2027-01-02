import { randomInt, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { portaoDoFornecedor } from '../../common/resposta-do-fornecedor';
import { chaveTelefone } from '../../common/telefone-chave';
import { ComprasParaAvisarService } from '../compras-prontas/compras-para-avisar.service';
import { apagarOsJogos, CIDADE, inserir, semearALojaDoPrototipo, semearOsJogos, type LojaDoPrototipo } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { AGORA } from '../compras-prontas/compras-prontas.teste-spec';
import { em, ENTREGAS_DO_DESENHO, lancadaAs, naDoca, type Doca } from '../compras-prontas/entregas/entregas.bancada.teste-spec';
import { PrecosService } from '../compras-prontas/precos.service';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { TEXTOS_DO_AVISO_DAS_COMPRAS as TEXTOS, TIPOS_DAS_COMPRAS, type AcaoDoAviso } from './mister-avisos-compras';
import { situacoesDasComprasNaVolta } from './mister-avisos-compras.leitura';
import { MisterAvisosService } from './mister-avisos.service';
import { TEXTOS_DAS_COMPRAS } from './mister-compras';
import { abrirOMisterDasCompras, botao, semHora, type Dita, type MisterDasCompras } from './mister-compras-pg.teste-spec';
import { MisterGuardadosService } from './mister-guardados.service';
import { MisterParaVoceService } from './mister-para-voce.service';
import { MisterPreferenciaService } from './mister-preferencia.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DAS COMPRAS NO MISTER (fase F5) de ponta a ponta, contra Postgres: o que chega, o pedido, o preço e a cobrança nascem pelos serviços
// das telas, e a leitura, a volta dos avisos, a escolha de quem recebe, os toques e a caixa "Para você" são os de verdade. De mentira, só a rede.
// Os textos e as horas, um por um, estão em `mister-avisos-compras.spec.ts`. O instante da história vai em cada chamada (ERR-2070). Tudo inventado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-avisos-compras-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const PIN = '482913';
const CIDADE_DAQUI = CIDADE + 7;
/** O que nunca vai para o log: o endereço, o contato, o telefone, o dinheiro, o nome e o texto do fornecedor. */
const NAO_VAI_AO_LOG = /@exemplo\.test|@loja\.test|90000-0000|5500\d{9}|\bCaio\b|\bMarcos\b|\bSônia\b|\bRute\b|Bebidas Litoral|Hortifrúti|Boa Mesa|Dois Irmãos|R\$|chave nova/;

descrever('os avisos das compras no Mister (Postgres)', () => {
  const [T, V] = [randomUUID(), randomUUID()];
  let m: MisterDasCompras;
  let p: LojaDoPrototipo;
  let doca: Doca;
  /**
   * A presidente; o presidente que ainda não criou o PIN de aprovação; a gerente do Centro, que não vê valores, e o do Norte; o gerente sem
   * loja; quem recebe a mercadoria; e a presidente da empresa ao lado.
   */
  let [renata, davi, bruna, lia, gil, ana, vera] = [] as unknown as AuthUser[];

  const q = (texto: string, valores: unknown[] = []) => m.q(texto, valores);

  let config: MisterAvisosConfigService;
  let paraAvisar: ComprasParaAvisarService;
  /** Só as compras: as outras fontes de aviso têm as specs delas. */
  let avisos: MisterAvisosService;
  let paraVoce: MisterParaVoceService;
  let guardados: MisterGuardadosService;
  /** O que acontece entre a leitura e a gravação de uma volta. */
  let noMeioDaVolta: (() => Promise<unknown>) | null = null;
  const modulos: any = { ativo: async () => true };
  /** As peças dos avisos, com as compras na última: o construtor tem 21. */
  const pecas = () => [m.db, config, m.numero, modulos, undefined, undefined, m.entrada, m.propostas, ...Array(13).fill(undefined), paraAvisar];

  beforeAll(async () => {
    m = await abrirOMisterDasCompras('mister-avisos-compras-pg');
    await q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Vizinha de Teste')`, [T, V]);
    p = await semearALojaDoPrototipo(m.daSemente, T, CIDADE_DAQUI);
    await semearOsJogos(m.daSemente, CIDADE_DAQUI);
    renata = await m.pessoa(T, 'Renata', 'presidente', null);
    davi = await m.pessoa(T, 'Davi', 'presidente', null);
    bruna = await m.pessoa(T, 'Bruna', 'gerente', p.centro);
    lia = await m.pessoa(T, 'Lia', 'gerente', p.norte);
    gil = await m.pessoa(T, 'Gil', 'gerente', null);
    ana = await m.pessoa(T, 'Ana', 'supervisao', p.centro);
    await inserir(m.daSemente, 'unidade', { tenant_id: V, nome: 'Única' });
    vera = await m.pessoa(V, 'Vera', 'presidente', null);
    await m.comEmail(renata, davi, bruna);
    await m.comPin(renata, PIN, 'girassol na varanda');
    await m.ligar(renata, davi, bruna, lia, gil, vera);
    doca = naDoca(m.daSemente, T, p, () => ana);
    // As duas notas do protótipo que também avisariam ficam com o preço de antes: aqui, o preço que muda é o do teste.
    for (const [item, preco] of [['gin', 62], ['alface', 2.25]] as const)
      await q(`update movimento_estoque set custo_unitario = $3 where tenant_id = $1 and item_id = $2 and tipo = 'entrada' and data >= '2027-01-11'`, [T, p.item[item], preco]);

    config = new MisterAvisosConfigService(m.db, m.s.auditoria);
    class SoDasCompras extends MisterAvisosService {
      override async situacoes(soEmpresas?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
        const lidas = await situacoesDasComprasNaVolta(m.db, paraAvisar, soEmpresas, agora);
        await noMeioDaVolta?.();
        return lidas;
      }
    }
    avisos = new (SoDasCompras as any)(...pecas());
    const preferencia = new MisterPreferenciaService(m.db);
    paraVoce = new (MisterParaVoceService as any)(m.db, m.ferramentas, preferencia, avisos, config, {}, m.propostas, m.entrada, m.numero, m.s.auditoria, {});
    const travas = { pedirVez: async () => ({ pode: true }), misterParado: async () => false };
    guardados = new (MisterGuardadosService as any)(m.db, m.ferramentas, paraVoce, avisos, m.numero, travas, preferencia, m.propostas, m.entrada);
  });
  afterAll(async () => {
    if (!m) return;
    await apagarOsJogos(m.daSemente, CIDADE_DAQUI).catch(() => undefined);
    await m.fechar([T, V]);
  });

  // ─── Os passos de cada teste ─────────────────────────────────────────────

  let registros: string[] = [];
  /** O que saiu pelo modelo aprovado, fora das 24 horas. */
  let modelos: { para: string; partes: string[]; toque: { id: string } }[] = [];
  /**
   * Os pedidos prontos da terça às 7h, do Centro: 4 (Bebidas Litoral, até as 15h, R$ 1.835,40), 5 (Hortifrúti, até as 16h) e 6 (Boa Mesa, até a
   * quarta ao meio-dia, R$ 2.925,50, acima do teto).
   */
  let pedido: Record<number, string> = {};

  beforeEach(async () => {
    process.env.COMPRAS_PRONTAS = '1';
    Object.assign(m.estado, { parado: false, qr: false, agora: AGORA });
    noMeioDaVolta = null;
    m.ditas.length = m.perguntas.length = m.rede.saidas.length = 0;
    modelos = [];
    m.rede.noEmail = async () => m.rede.aceito();
    jest.spyOn(global, 'fetch').mockImplementation(m.rede.fetch as any);
    jest.spyOn(m.numero as any, 'enviarOModelo').mockImplementation(async (para: any, _modelo: any, partes: any, toque: any) => {
      modelos.push({ para, partes, toque });
      return { wamid: `wamid.${randomUUID()}` };
    });
    registros = [];
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((x: unknown) => void registros.push(String(x)));
    // O que o teste recebeu sai com o lançamento dele. As notas do protótipo não têm a hora da conferência, e ficam.
    const recebidos = `select id from recebimento where tenant_id = $1 and conferido_em is not null`;
    await q(
      `delete from movimento_estoque where tenant_id = $1 and (ref_id in (select id from compra_item where tenant_id = $1)
          or ref_id in (select id from recebimento_item where tenant_id = $1 and recebimento_id in (${recebidos})))`, [T]);
    await q(`delete from recebimento_item where tenant_id = $1 and recebimento_id in (${recebidos})`, [T]);
    await q('delete from recebimento where tenant_id = $1 and conferido_em is not null', [T]);
    await q('update colaborador set perfil_acesso_id = null where tenant_id = $1', [T]);
    for (const t of [
      'perfil_acesso', 'mister_aviso', 'mister_calado', 'mister_sinal', 'mister_proposta', 'mister_enviada', 'mister_tela', 'compra_diferenca', 'compra_envio', 'compra_rascunho', 'compra_cotacao',
      'compra_rascunho_loja', 'compra_item', 'compra_lista', 'compra_pin', 'compra_ajuste',
    ])
      await q(`delete from ${t} where tenant_id = $1`, [T]);

    await q('insert into compra_ajuste (tenant_id, ultimo_numero, teto_dia_centavos) values ($1, 3, 250000)', [T]);
    const { pedidos } = await m.s.pedidos.listar(renata, p.centro, AGORA);
    pedido = Object.fromEntries(pedidos.map((x) => [x.numero, x.id]));
    paraAvisar = new ComprasParaAvisarService(m.db, new PrecosService(m.db, m.s.auditoria), m.s.diferencas, m.s.fornecedores);
    (avisos as any).compras = paraAvisar;
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    expect(registros.join('\n')).not.toMatch(NAO_VAI_AO_LOG);
  });

  const doBanco = (): Promise<any[]> =>
    q(`select id::text as id, tipo, chave, titulo, detalhe, situacao, dados, unidade_id::text as loja, entregas from mister_aviso where tenant_id = $1 order by aberto_em, titulo`, [T]);
  const abertos = async (): Promise<string[]> => (await doBanco()).filter((a) => a.situacao === 'aberto').map((a) => a.chave.split(':')[0]);
  const umAviso = async (assunto: string): Promise<any> => (await doBanco()).filter((a) => a.chave.startsWith(`${assunto}:`)).at(-1);

  /**
   * Uma volta dos avisos naquela hora do relógio da loja. As pessoas falaram com o Mister há pouco, ou em `ultima`; e o aviso que abriu fica com
   * a hora da história: a que o banco põe é a de verdade.
   */
  const volta = async (quando: string, o: { ultima?: string; por?: MisterAvisosService } = {}): Promise<Dita[]> => {
    const agora = em(quando);
    m.estado.agora = agora;
    const antes = (await doBanco()).map((a) => a.id);
    await q('update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1', [T, em(o.ultima ?? quando)]);
    const de0 = m.ditas.length;
    await (o.por ?? avisos).volta([T, V], agora);
    await q('update mister_aviso set aberto_em = $2 where tenant_id = $1 and not (id = any($3::uuid[]))', [T, agora, antes]);
    await q('update mister_vinculo set ultima_entrada_em = now() where tenant_id = $1', [T]);
    return m.ditas.slice(de0);
  };
  const quem = (ditas: readonly { para: string }[]): string[] => ditas.map((d) => [renata, davi, bruna, lia, gil, vera].find((u) => m.telefoneDe(u) === d.para)?.nome ?? '?').sort();
  const para = (ditas: readonly Dita[], u: AuthUser): Dita => {
    const dela = ditas.filter((d) => d.para === m.telefoneDe(u));
    if (dela.length !== 1) throw new Error(`${u.nome} recebeu ${dela.length} mensagens`);
    return dela[0];
  };
  const botoes = (d: Pick<Dita, 'botoes'>): string[] => (d.botoes ?? []).map((b) => b.titulo);
  const toca = async (u: AuthUser, id: string): Promise<Dita[]> => (await m.toca(u, id)).ditas;
  const oBotao = (acao: AcaoDoAviso, aviso: string): string => `cfo:${acao}:${aviso}`;

  /**
   * O fornecedor responde pelo WhatsApp da loja, pela porta de verdade. Ela vive no relógio de hoje: a mensagem vem ao dia de hoje para a resposta
   * entrar, e as duas voltam à história.
   */
  const eleResponde = async (envio: string, texto: string, quando: string): Promise<void> => {
    const telefone = `5521${String(randomInt(1e9)).padStart(9, '9')}`;
    const [antes] = await q('select reservado_em from compra_envio where id = $1', [envio]);
    await q(`update compra_envio set canal = 'whatsapp', para_chave = $2, reservado_em = now() where id = $1`, [envio, chaveTelefone(telefone)]);
    expect(await portaoDoFornecedor(m.db, { tenantId: T, telefone, texto, id: `wamid.${randomUUID()}` })).toBe(true);
    const [{ respostas }] = await q('select respostas from compra_envio where id = $1', [envio]);
    // É neste formato, comparado como texto, que a leitura dos avisos acha a resposta nova.
    expect(respostas).toEqual([expect.objectContaining({ em: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/), quem: null })]);
    respostas[0].em = em(quando).toISOString();
    await q('update compra_envio set reservado_em = $2, respondido_em = $3, respostas = $4::jsonb where id = $1', [envio, antes.reservado_em, respostas[0].em, JSON.stringify(respostas)]);
  };
  const textos = (ditas: readonly { texto: string }[]): string[] => ditas.map((d) => d.texto);
  /** Só estes pedidos prontos continuam abertos. */
  const so = (...numeros: number[]) =>
    q(`update compra_rascunho set situacao = 'descartado', fechado_em = $3 where tenant_id = $1 and tipo = 'pedido' and not (numero = any($2::int[]))`, [T, numeros, AGORA]);
  /** A pessoa vê a mensagem na conversa e digita a frase. */
  const manda = async (u: AuthUser, numero: number): Promise<string> => {
    await m.chama(u, 'mensagem_ao_fornecedor', { tipo: 'pedido', numeros: [numero] });
    return semHora(await (await m.digita(u, `enviar ${numero}`)).fim());
  };
  /** Como o Drizzle dá o erro do banco: a consulta e os valores na mensagem. */
  const doBancoFora = () =>
    Object.assign(new Error('Failed query: select … params: litoral@exemplo.test,Caio'), { cause: Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }) });

  // ─── O pedido que sai hoje ───────────────────────────────────────────────

  it('o pedido de hoje: quem recebe, o que cada um lê, um lembrete, e o "enviar" digitado em seguida manda sem mostrar de novo', async () => {
    await so(4);
    expect(await volta('2027-01-12T09:59')).toEqual([]);
    const saiu = await volta('2027-01-12T10:00');
    // Nem o gerente da outra loja, nem o sem loja, nem a empresa ao lado.
    expect(quem(saiu)).toEqual(['Bruna', 'Davi', 'Renata']);
    const { texto } = para(saiu, renata);
    expect(texto).toBe([
      '🛒 O pedido para Bebidas Litoral precisa sair hoje até as 15:00 (loja Centro).',
      'Está pronto, é o rascunho 4:\n• Cerveja long neck: 7 caixas de 24 garrafas\n• Refrigerante em lata: 25 fardos de 12 latas',
      'Domingo, 17/01, tem jogo (Azulão x Estrela). Pelos dias parecidos, somei 60 garrafas e 40 latas.',
      'Dá R$ 1.835,40, pelos preços da última nota.',
      'Para mandar, digite *enviar 4*.',
    ].join('\n\n'));
    expect(para(saiu, davi).texto).toBe(texto);
    expect(para(saiu, bruna).texto).toBe(texto.replace('Dá R$ 1.835,40, pelos preços da última nota.\n\n', ''));
    for (const u of [renata, davi, bruna]) expect(botoes(para(saiu, u))).toEqual(['Ver a conta', 'Mudar']);
    // O que fica gravado como texto do aviso é o que todos podem ler.
    expect((await umAviso('pedir_hoje')).detalhe).not.toMatch(/R\$|enviar/);

    const [conta] = await toca(bruna, botao(para(saiu, bruna), 'Ver a conta'));
    expect(conta.texto).toMatch(/^\*A conta do rascunho 4, para Bebidas Litoral\*\nFeita hoje, às 07:00\.\n\n• Cerveja long neck, 7 caixas: usa 22 por dia/);
    const [mudar] = await toca(renata, botao(para(saiu, renata), 'Mudar'));
    expect(mudar).toMatchObject({ texto: 'Está em Estoque › Pedidos.', link: { titulo: 'Abrir no Regem' } });
    expect(mudar.link?.url.endsWith(`/operacao?aba=compras&pronto=${pedido[4]}&loja=${p.centro}`)).toBe(true);

    for (const quando of ['2027-01-12T10:01', '2027-01-12T13:59']) expect([quando, await volta(quando)]).toEqual([quando, []]);
    const lembrete = await volta('2027-01-12T14:00');
    expect(quem(lembrete)).toEqual(['Bruna', 'Davi', 'Renata']);
    expect(para(lembrete, renata).texto).toBe(texto.replace('🛒 ', '🔔 Lembrete: '));

    const x = await m.digita(renata, 'enviar 4');
    expect(semHora(await x.fim())).toBe(
      '✅ Feito às HH:MM. Mandado para Caio, por e-mail. A resposta vai para o seu e-mail: quando ela chegar, marque no Regem. Se não responderem até hoje, às 18:00, eu aviso.',
    );
    expect(m.rede.saidas).toEqual([expect.objectContaining({ para: 'litoral@exemplo.test' })]);
    // Mandado, o aviso fecha sem dizer nada.
    expect([await volta('2027-01-12T14:02'), await abertos()]).toEqual([[], []]);
  });

  it('acima do teto, a gerente pede pelo botão e o presidente fica sabendo; na hora do lembrete, um só para cada um', async () => {
    const saiu = await volta('2027-01-13T08:00');
    expect(quem(saiu)).toEqual(['Bruna', 'Davi', 'Renata']);
    const dela = para(saiu, bruna);
    expect(dela.texto).toMatch(/teto/);
    expect(dela.texto).not.toMatch(/R\$|enviar 6/);
    expect(botoes(dela)).toEqual(['Pedir ao presidente', 'Ver a conta', 'Mudar']);
    expect(para(saiu, renata).texto).toMatch(/R\$ 2\.925,50.*\n\nPara mandar, digite \*enviar 6\*\.$/s);

    expect(textos(await toca(bruna, botao(dela, 'Pedir ao presidente')))).toEqual([TEXTOS_DAS_COMPRAS.pediuAoPresidente]);
    const pediu = await volta('2027-01-13T08:05');
    expect(quem(pediu)).toEqual(['Davi', 'Renata']);
    expect(para(pediu, renata).texto).toMatch(/^🛒 Bruna pediu para você mandar o pedido para Distribuidora Boa Mesa \(loja Centro\)\.\n\n.*teto.*\n\nPara mandar, digite \*enviar 6\*\.$/s);
    // O botão já serviu: o de antes diz que mudou, e o pedido não se repete.
    expect(await volta('2027-01-13T08:06')).toEqual([]);
    const lembrete = await volta('2027-01-13T11:00');
    expect(quem(lembrete)).toEqual(['Bruna', 'Davi', 'Renata']);
    expect(para(lembrete, bruna).texto).toMatch(/Bruna já pediu ao presidente\.$/);
    expect(botoes(para(lembrete, bruna))).toEqual(['Ver a conta', 'Mudar']);

    // Acima do teto, o "enviar" depois do aviso leva à página do PIN.
    const { ditas: [link] } = await m.digita(renata, 'enviar 6');
    expect(semHora(await m.digitaOPin(renata, link, PIN))).toMatch(/^✅ Feito às HH:MM\. Mandado para Sônia, por e-mail\..* eu aviso\.$/);
    expect([await volta('2027-01-13T11:05'), await abertos()]).toEqual([[], []]);
  });

  it('o limite de madrugada se avisa na noite de antes, com a loja aberta', async () => {
    await so(6);
    await q(`update compra_rascunho set limite_hora = '02:00' where id = $1`, [pedido[6]]);
    expect(await volta('2027-01-12T20:59')).toEqual([]);
    const saiu = await volta('2027-01-12T21:00');
    expect(para(saiu, renata).texto).toMatch(/^🛒 O pedido para Distribuidora Boa Mesa precisa sair até as 02:00 desta madrugada \(loja Centro\)\./);
    expect(quem(await volta('2027-01-12T23:00'))).toEqual(['Bruna', 'Davi', 'Renata']);
    expect([await volta('2027-01-13T02:00'), await abertos()]).toEqual([[], []]);
  });

  it('sem resposta até a hora dita, avisa; "Ele já respondeu" fecha para todos', async () => {
    await so(4);
    m.estado.agora = em('2027-01-12T10:05');
    await manda(renata, 4);
    expect(await volta('2027-01-12T14:04')).toEqual([]);
    const saiu = await volta('2027-01-12T14:06');
    expect(quem(saiu)).toEqual(['Bruna', 'Davi', 'Renata']);
    expect(para(saiu, bruna)).toMatchObject({
      texto: [
        '💬 Bebidas Litoral não respondeu ao pedido 4 (loja Centro).', 'A mensagem foi hoje, às 10:05, por e-mail. Era para responder até hoje, às 14:05.',
        'A resposta por e-mail vai para quem mandou: se ela já chegou, toque em "Ele já respondeu".',
        'Quem liga é você: eu não cobro resposta sozinho. O telefone do cadastro é (21) 90000-0000.',
      ].join('\n\n'),
    });
    expect(botoes(para(saiu, bruna))).toEqual(['Ele já respondeu', 'Abrir no Regem', 'Agora não']);

    expect(textos(await toca(bruna, botao(para(saiu, bruna), 'Ele já respondeu')))).toEqual(['Anotado: ele respondeu.']);
    expect(await q('select respondido_em is not null as sim from compra_envio where tenant_id = $1', [T])).toEqual([{ sim: true }]);
    expect(textos(await toca(renata, botao(para(saiu, renata), 'Ele já respondeu')))).toEqual(['Este aviso já fechou. Como está agora fica em Estoque › Pedidos.']);
    expect([await volta('2027-01-12T14:07'), await abertos()]).toEqual([[], []]);
  });

  // ─── O preço, a cotação e o golpe ────────────────────────────────────────

  it('o preço que subiu vai a quem vê valores; o botão escreve a cotação, e a resposta com chave Pix nova chega com o alerta', async () => {
    await so();
    await doca.pedido('mesa', '2027-01-14T10:00', [{ item: 'mucarela', pediu: 36, veio: 36, custo: 44.7 }]);
    const saiu = await volta('2027-01-14T10:30');
    // A gerente não vê valores em reais.
    expect(quem(saiu)).toEqual(['Davi', 'Renata']);
    expect(para(saiu, renata).texto).toMatch(/^🏷️ Muçarela subiu 12% em uma nota \(loja Centro\)\.\n\nA nota é de 14\/01, de Distribuidora Boa Mesa\. /);
    expect(botoes(para(saiu, renata))).toEqual(['Escrever a cotação', 'Abrir no Regem', 'Agora não']);

    // Com a permissão, ela recebe o próximo, com os valores.
    await m.comPerfil(bruna, { estoque: { ver: true, criar: true }, ver_financeiro: true });
    await doca.pedido('mesa', '2027-01-14T14:00', [{ item: 'oleo', pediu: 54, veio: 54, custo: 9.2 }]);
    const outro = await volta('2027-01-14T14:05');
    expect(quem(outro)).toEqual(['Bruna', 'Davi', 'Renata']);
    expect(para(outro, bruna).texto).toBe(para(outro, renata).texto);

    // Só um fornecedor vende este insumo: não há com quem comparar, e a pessoa diz a quem mais pedir. O aviso segue aberto.
    const [aQuem] = await toca(renata, botao(para(saiu, renata), 'Escrever a cotação'));
    expect(aQuem.texto).toBe(TEXTOS.cotarComQuem('Muçarela'));
    expect(aQuem.link?.url.endsWith(`/operacao?aba=precos&insumo=${p.item.mucarela}&loja=${p.centro}`)).toBe(true);
    await inserir(m.daSemente, 'item_fornecedor', { tenant_id: T, item_id: p.item.mucarela, fornecedor_id: p.fornecedor.irmaos });
    const [cotacao] = await toca(renata, botao(para(saiu, renata), 'Escrever a cotação'));
    expect(cotacao.texto).toMatch(/^\*Rascunhos 7 e 8: cotação\*\nCentro\n/);
    expect(cotacao.texto).toMatch(/Para mandar, digite \*enviar 7 e 8\*\.$/);
    expect(m.rede.saidas).toEqual([]);
    // Respondido, o aviso não volta, e o preço continua alto.
    expect([await volta('2027-01-14T14:06'), await abertos()]).toEqual([[], ['preco']]);
    expect((await umAviso('preco')).titulo).toMatch(/^Óleo/);

    const { ditas: [link] } = await m.digita(renata, 'enviar 7 e 8');
    await m.digitaOPin(renata, link, PIN);
    const [{ id: cotacaoId }] = await q('select id::text as id from compra_cotacao where tenant_id = $1', [T]);
    const [envio] = await q(
      `select e.id::text as id, f.nome from compra_envio e join fornecedor f on f.id = e.fornecedor_id where e.tenant_id = $1 order by f.nome`, [T]);
    const cadastro = () => q(`select to_jsonb(f) as f from fornecedor f where tenant_id = $1 order by nome`, [T]);
    const comoEstava = await cadastro();
    await eleResponde(envio.id, 'A muçarela sai a 41,20 o quilo. Fechando hoje no Pix desta chave nova, tiro 5%: 21999990000', '2027-01-14T14:20');
    expect(await volta('2027-01-14T14:21')).toEqual([]);
    const respondeu = await volta('2027-01-14T14:30');
    expect(quem(respondeu)).toEqual(['Bruna', 'Davi', 'Renata']);
    const { texto } = para(respondeu, renata);
    expect(texto).toMatch(new RegExp(`^💬 ${envio.nome} respondeu à cotação de Muçarela \\(loja Centro\\)\\.\\n\\nEle escreveu: "A muçarela sai a 41,20 o quilo\\.`));
    expect(texto).not.toMatch(/21999990000/);
    expect(texto).toMatch(/Pix/);
    expect(botoes(para(respondeu, renata))).toEqual(['Ver a comparação']);
    const [comparar] = await toca(renata, botao(para(respondeu, renata), 'Ver a comparação'));
    expect(comparar.link?.url.endsWith(`/operacao?aba=precos&cotacao=${cotacaoId}&loja=${p.centro}`)).toBe(true);
    // Nada do que ele escreveu mudou o cadastro.
    expect(await cadastro()).toEqual(comoEstava);
  });

  // ─── O que chegou diferente, e o crédito ─────────────────────────────────

  it('o que chegou diferente vai só ao presidente: a mensagem se vê antes, e "Eu falo com ele" fecha', async () => {
    await doca.nota('horti', '2027-01-11T09:41', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial' }], { nota: '4.812' });
    const saiu = await volta('2027-01-11T10:00');
    expect(quem(saiu)).toEqual(['Davi', 'Renata']);
    expect(para(saiu, renata).texto).toMatch(/^📦 A entrega de Hortifrúti Vale Verde veio diferente \(loja Centro\)\.\n\n.*Quem conferiu foi Ana, hoje, às 09:41\.\n\nA mensagem pedindo o crédito está pronta: é o rascunho 7\. Nada vai antes de você conferir\.\n\nO crédito é de R\$ 96,00\.$/s);
    expect(botoes(para(saiu, renata))).toEqual(['Ver a mensagem', 'Eu falo com ele', 'Agora não']);

    const [mensagem] = await toca(renata, botao(para(saiu, renata), 'Ver a mensagem'));
    expect(mensagem.texto).toMatch(/^\*Rascunho 7: cobrança para Hortifrúti Vale Verde\*.*Para mandar, digite \*enviar 7\*\.$/s);
    expect(await volta('2027-01-11T10:01')).toEqual([]);
    expect(textos(await toca(davi, botao(para(saiu, davi), 'Eu falo com ele')))).toEqual(['Combinado. Quando ele entregar de novo, eu pergunto se o crédito veio.']);
    expect(await q('select falou_em is not null as sim from compra_diferenca where tenant_id = $1', [T])).toEqual([{ sim: true }]);
    expect([await volta('2027-01-11T10:02'), await abertos()]).toEqual([[], []]);
    expect((await umAviso('diferenca')).dados).toMatchObject({ resposta: 'falo', respondidoPor: davi.colaboradorId });
  });

  it('o crédito prometido, quando ele entrega de novo: "Já veio" acerta, e "Cobrar de novo" mostra a mensagem', async () => {
    const prometido = async (): Promise<Dita[]> => {
      await doca.nota('horti', '2027-01-08T08:10', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial' }], { nota: '4.790' });
      const [d] = await m.s.diferencas.listar(renata, p.centro, em('2027-01-08T09:00')).then((l) => l.itens);
      const { versao } = await m.s.diferencas.falo(renata, p.centro, d.id, { versao: d.versao }, em('2027-01-08T09:00'));
      await m.s.diferencas.responder(renata, p.centro, d.id, { versao, diz: 'proxima', texto: 'Acerto na próxima.', dia: '2027-01-08' }, em('2027-01-08T09:30'));
      expect(await volta('2027-01-11T07:59')).toEqual([]);
      await doca.nota('horti', '2027-01-11T08:05', [{ item: 'alface', pediu: 48, veio: 48, custo: 2.25 }]);
      return volta('2027-01-11T09:00');
    };
    const saiu = await prometido();
    expect(quem(saiu)).toEqual(['Davi', 'Renata']);
    expect(para(saiu, renata).texto).toMatch(/^📦 Confira se o crédito de Hortifrúti Vale Verde veio \(loja Centro\)\.\n\nEle prometeu acertar Tomate \(.*\) e entregou de novo em segunda, 11\/01\. Veja na nota dessa entrega se o crédito veio\.\n\nSão R\$ 96,00\.\n\nSe não veio, a cobrança está escrita: é o rascunho 8\.$/);
    expect(botoes(para(saiu, renata))).toEqual(['Já veio', 'Cobrar de novo', 'Eu falo com ele']);
    const [deNovo] = await toca(renata, botao(para(saiu, renata), 'Cobrar de novo'));
    expect(deNovo.texto).toMatch(/^\*Rascunho 8: cobrança para Hortifrúti Vale Verde\*.*Para mandar, digite \*enviar 8\*\.$/s);
    expect(textos(await toca(renata, botao(para(saiu, renata), 'Já veio')))).toEqual(['Anotado: está acertada. Se foi engano, reabra em Estoque › Recebimento, em Diferenças.']);
    expect(await q('select acertada_em is not null as sim from compra_diferenca where tenant_id = $1', [T])).toEqual([{ sim: true }]);
    expect([await volta('2027-01-11T09:01'), await abertos()]).toEqual([[], []]);
  });

  // ─── Quem costuma atrasar ────────────────────────────────────────────────

  it('na véspera da entrega de quem costuma atrasar: o botão escreve o pedido de outra hora, e o aviso não volta na semana', async () => {
    await so();
    for (const [dia, tarde] of ENTREGAS_DO_DESENHO.horti) await doca.nota('horti', `${dia}T${lancadaAs('horti', tarde)}`, [{ item: 'alface', pediu: 12, veio: 12, custo: 2.25 }]);
    const esperada = (dia: string) => inserir(m.daSemente, 'compra_lista', { tenant_id: T, unidade_id: p.centro, nome: `Verdura de ${dia}`, fornecedor_id: p.fornecedor.horti, data_recebimento: dia, status: 'aberta' });
    await esperada('2027-01-13');
    expect(await volta('2027-01-12T16:59')).toEqual([]);
    const saiu = await volta('2027-01-12T17:00');
    expect(quem(saiu)).toEqual(['Bruna', 'Davi', 'Renata']);
    expect(para(saiu, bruna).texto).toMatch(/^🚚 Hortifrúti Vale Verde costuma atrasar, e a próxima entrega é quarta, 13\/01 \(loja Centro\)\.\n\nDas últimas 6 entregas, 4 chegaram depois do combinado: em média, 1h40 de atraso\. O combinado é às 08:00\./);
    expect(botoes(para(saiu, bruna))).toEqual(['Pedir às 07:00', 'Agora não']);

    // "Agora não" é só de quem tocou, e a hora combinada segue valendo.
    expect(textos(await toca(davi, botao(para(saiu, davi), 'Agora não')))).toEqual(['Combinado: a entrega segue na hora combinada.']);
    const [recado] = await toca(bruna, botao(para(saiu, bruna), 'Pedir às 07:00'));
    expect(recado.texto).toMatch(/^\*Rascunho 7: .*07:00.*Para mandar, digite \*enviar 7\*\.$/s);
    expect([await volta('2027-01-12T17:01'), await abertos()]).toEqual([[], []]);
    await esperada('2027-01-15');
    expect(await volta('2027-01-14T17:00')).toEqual([]);
  });

  // ─── A licença que vence ─────────────────────────────────────────────────

  it('a licença de quem vende alimento, perto de vencer: o botão escreve o pedido da nova, e a que não pede ninguém não avisa', async () => {
    await so();
    const dia = (d: string): Date => em(`${d}T12:00`);
    const guardar = (fornecedor: string, validade: string | null, guardada = '2026-11-20') =>
      inserir(m.daSemente, 'compra_licenca', { tenant_id: T, fornecedor_id: fornecedor, validade, foto_ref: `/api/v1/uploads/${T}/${randomUUID()}.jpg`, guardada_em: dia(guardada), guardada_por: renata.colaboradorId });
    try {
      for (const [f, item] of [['mesa', 'bacon'], ['horti', 'alface'], ['litoral', 'cerveja']] as const) await doca.nota(f, '2027-01-11T09:00', [{ item, pediu: 1, veio: 1, custo: 2.25 }]);
      const velha = await guardar(p.fornecedor.mesa, '2027-01-13', '2026-01-10');
      await guardar(p.fornecedor.mesa, '2027-01-18'); // a que vale é a última
      await guardar(p.fornecedor.horti, '2027-02-12'); // faltam 31 dias
      await guardar(p.fornecedor.litoral, '2027-01-01'); // venceu há mais de uma semana: fica na tela
      const daLicenca = (ditas: readonly Dita[]): Dita[] => ditas.filter((d) => d.texto.startsWith('📄'));

      expect(daLicenca(await volta('2027-01-12T08:59'))).toEqual([]);
      const saiu = daLicenca(await volta('2027-01-12T09:00'));
      expect(quem(saiu)).toEqual(['Bruna', 'Davi', 'Renata']);
      expect(para(saiu, bruna).texto).toMatch(/^📄 A licença sanitária de Distribuidora Boa Mesa vence em 18\/01 \(loja Centro\)\.\n\n/);
      expect((await umAviso('licenca')).chave).not.toContain(velha);

      expect(textos(await toca(davi, botao(para(saiu, davi), 'Agora não')))).toEqual(['Combinado. Ela continua em Cadastros › Fornecedores.']);
      const [recado] = await toca(bruna, botao(para(saiu, bruna), 'Pedir a licença'));
      expect(recado.texto).toMatch(/^\*Rascunho \d+: .*A sua que temos vale até 18\/01\/2027\. Pode mandar uma foto da nova.*Para mandar, digite \*enviar \d+\*\.$/s);
      expect([daLicenca(await volta('2027-01-12T09:01')), (await umAviso('licenca')).situacao]).toEqual([[], 'resolvido']);
      // O dia seguinte é dela para a do hortifrúti, que chega aos 30 dias.
      expect(textos(daLicenca(await volta('2027-01-13T09:00'))).every((t) => t.includes('Hortifrúti Vale Verde vence em 12/02'))).toBe(true);

      // Com "Pedir a licença" desligado, ninguém é avisado, e o que estava aberto fecha calado.
      await q('update compra_ajuste set pedir_licenca = false where tenant_id = $1', [T]);
      expect(daLicenca(await volta('2027-01-13T10:05'))).toEqual([]);
      expect((await umAviso('licenca')).situacao).toBe('resolvido');
    } finally {
      await q('delete from compra_licenca where tenant_id = $1', [T]);
    }
  });

  // ─── Depois, e só para mim ───────────────────────────────────────────────

  it('"Agora não" cala o aviso só para quem tocou, e ele volta na manhã seguinte com o texto desta pessoa', async () => {
    await so();
    await m.comPerfil(bruna, { estoque: { ver: true, criar: true }, ver_financeiro: true });
    await doca.pedido('mesa', '2027-01-14T10:00', [{ item: 'mucarela', pediu: 36, veio: 36, custo: 44.7 }]);
    const saiu = await volta('2027-01-14T10:30');
    expect(textos(await toca(bruna, botao(para(saiu, bruna), 'Agora não')))).toEqual(['Combinado. Volto a falar disto amanhã, às 09:00, se ainda valer.']);
    const { id } = await umAviso('preco');
    expect(await q(`select colaborador_id::text as quem, escopo, alvo, motivo, ate = '2027-01-15T12:00:00Z' as as_nove from mister_calado where tenant_id = $1`, [T])).toEqual([
      { quem: bruna.colaboradorId, escopo: 'caso', alvo: id, motivo: 'agora_nao', as_nove: true },
    ]);
    expect([await volta('2027-01-14T10:31'), await abertos()]).toEqual([[], ['preco']]);

    // Na manhã seguinte ela já não vê valores: o que volta é o que ela pode ler agora.
    const voltou = async (quando: string): Promise<Dita[]> => {
      await q('update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1', [T, em(quando)]);
      const de0 = m.ditas.length;
      await guardados.volta(em(quando), T);
      return m.ditas.slice(de0);
    };
    expect(await voltou('2027-01-15T08:59')).toEqual([]);
    const [denovo, ...outras] = await voltou('2027-01-15T09:00');
    expect([quem([denovo]), outras]).toEqual([['Bruna'], []]);
    expect(denovo.texto).toBe(`Você pediu para eu voltar a falar disto:\n\n${para(saiu, bruna).texto}`);
    expect(botoes(denovo)).toEqual(['Escrever a cotação', 'Abrir no Regem', 'Agora não']);
  });

  // ─── Fora das 24 horas, pela conexão por QR Code e na tela ───────────────

  it('fora das 24 horas vai só o título, pelo modelo; o toque traz o texto desta pessoa, e o "enviar" passa a valer', async () => {
    await so(4);
    expect(await volta('2027-01-12T10:00', { ultima: '2027-01-11T09:00' })).toEqual([]);
    expect(quem(modelos)).toEqual(['Bruna', 'Davi', 'Renata']);
    for (const x of modelos) expect(x.partes.join(' ')).not.toMatch(/R\$|enviar|fardos/);
    const { id } = await umAviso('pedir_hoje');
    expect(modelos[0].toque).toEqual({ tipo: 'aviso', id });

    expect((await m.digita(renata, 'enviar 4')).fez).toBe('pergunta');
    const mostra = async (u: AuthUser): Promise<{ achou: boolean; ditas: Dita[] }> => {
      const de0 = m.ditas.length;
      return { achou: await avisos.mostrarPeloToque(id, await m.comoTocou(u)), ditas: m.ditas.slice(de0) };
    };
    const [dela] = (await mostra(renata)).ditas;
    expect(dela.texto).toMatch(/Dá R\$ 1\.835,40.*Para mandar, digite \*enviar 4\*\.$/s);
    expect(botoes(dela)).toEqual(['Ver a conta', 'Mudar']);
    expect((await mostra(bruna)).ditas[0].texto).not.toMatch(/R\$/);
    // Quem não recebeu pelo modelo não o abre, nem quem perdeu o acesso depois.
    for (const u of [lia, gil, vera]) expect([u.nome, await mostra(u)]).toEqual([u.nome, { achou: false, ditas: [] }]);
    await m.comPerfil(bruna, { estoque: { ver: true } });
    expect(await mostra(bruna)).toEqual({ achou: false, ditas: [] });

    expect(semHora(await (await m.digita(renata, 'enviar 4')).fim())).toMatch(/^✅ Feito às HH:MM\. Mandado para Caio/);
    expect(textos((await mostra(renata)).ditas)).toEqual([expect.stringMatching(/fardos/)]);
    await volta('2027-01-12T10:10');
    expect(textos((await mostra(renata)).ditas)).toEqual(['Este aviso já fechou. Como está agora fica em Estoque › Pedidos.']);
  });

  it('pela conexão por QR Code, sem botão nenhum: o "enviar" serve do mesmo jeito, e o resto se responde na tela', async () => {
    m.estado.qr = true;
    await so(4);
    await doca.nota('horti', '2027-01-11T09:41', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial' }], { nota: '4.812' });
    const saiu = (await volta('2027-01-12T10:00')).filter((d) => d.para === m.telefoneDe(renata));
    expect(saiu.map((d) => botoes(d))).toEqual([[], []]);
    const [oPedido, aDiferenca] = [saiu.find((d) => /^🛒/.test(d.texto)) as Dita, saiu.find((d) => /^📦/.test(d.texto)) as Dita];
    expect(oPedido.texto).toMatch(/Para mandar, digite \*enviar 4\*\.$/);
    expect(aDiferenca.texto).toMatch(/Mister › Para você/);
  });

  it('em Mister › Para você, cada um vê o que é dele, com o texto e os botões da tela', async () => {
    await so(4);
    await doca.nota('horti', '2027-01-11T09:41', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial' }], { nota: '4.812' });
    await volta('2027-01-12T10:00');
    const daTela = async (u: AuthUser) => (await paraVoce.daTela(u, {})).itens.filter((i) => i.tipo.startsWith('compra_')).sort((a, b) => (a.tipo < b.tipo ? 1 : -1));
    const dela = await daTela(renata);
    expect(dela.map((i) => [i.tipo, i.situacao, i.obrigatorio, i.loja])).toEqual([['compra_pedido', 'espera', false, 'Centro'], ['compra_diferenca', 'espera', false, 'Centro']]);
    expect(dela[0]).toMatchObject({
      titulo: 'O pedido para Bebidas Litoral precisa sair hoje até as 15:00 (loja Centro)', ate: '2027-01-12', semResposta: 'o pedido não sai, e a hora dele passa',
      porque: expect.stringMatching(/Dá R\$ 1\.835,40, pelos preços da última nota\.\n\nPara mandar, digite "enviar 4" na conversa do Mister\.$/),
    });
    expect(dela.map((i) => i.botoes.map((b) => b.titulo))).toEqual([['Ver a conta', 'Mudar'], ['Ver a mensagem', 'Eu falo com ele']]);
    const daGerente = await daTela(bruna);
    expect(daGerente.map((i) => i.tipo)).toEqual(['compra_pedido']);
    expect(JSON.stringify(daGerente)).not.toMatch(/R\$/);
    for (const u of [lia, gil]) expect([u.nome, await daTela(u)]).toEqual([u.nome, []]);
  });

  // ─── Quem toca, e o que não volta ────────────────────────────────────────

  it('o toque confere quem é a pessoa agora: o de outra loja, o sem loja, o de outra empresa e o de quem perdeu a permissão não fazem nada', async () => {
    await so(4);
    const saiu = await volta('2027-01-12T10:00');
    const conta = botao(para(saiu, bruna), 'Ver a conta');
    for (const u of [lia, gil]) expect([u.nome, textos(await toca(u, conta))]).toEqual([u.nome, [TEXTOS.naoESeu]]);
    // Nem que o aviso existe se diz à empresa ao lado.
    expect(textos(await toca(vera, conta)).join()).not.toMatch(/aviso|compras|Litoral/i);
    const { id } = await umAviso('pedir_hoje');
    // O botão que o aviso não tem, com o id montado à mão.
    for (const acao of ['falo', 'cotar', 'agoranao'] as const) expect(textos(await toca(renata, oBotao(acao, id)))).toEqual(['Isto mudou desde a mensagem. Como está agora fica em Estoque › Pedidos.']);
    await m.comPerfil(bruna, { estoque: { ver: true } });
    expect(textos(await toca(bruna, conta))).toEqual([TEXTOS.naoESeu]);
    // Sem a permissão, a volta seguinte também não fala com ela.
    expect(quem(await volta('2027-01-12T14:00'))).toEqual(['Davi', 'Renata']);
  });

  it('com a sessão que pede o PIN, o botão que mostra ou muda espera por ele; abrir a tela, não', async () => {
    await so(4);
    const saiu = await volta('2027-01-12T10:00');
    const pendente = jest.spyOn(m.propostas, 'sessaoPendente').mockResolvedValue(true);
    expect(await toca(renata, botao(para(saiu, renata), 'Ver a conta'))).toEqual([]);
    expect(textos(await toca(renata, botao(para(saiu, renata), 'Mudar')))).toEqual(['Está em Estoque › Pedidos.']);
    expect(pendente).toHaveBeenCalledTimes(1);
  });

  it('respondido entre a leitura e a gravação de uma volta, o aviso não abre de novo', async () => {
    await doca.nota('horti', '2027-01-11T09:41', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial' }], { nota: '4.812' });
    await volta('2027-01-11T10:00');
    const { id } = await umAviso('diferenca');
    noMeioDaVolta = async () => {
      noMeioDaVolta = null;
      await toca(renata, oBotao('falo', id));
    };
    expect(quem(await volta('2027-01-11T10:01'))).toEqual(['Renata']);
    expect((await doBanco()).map((a) => [a.id, a.situacao])).toEqual([[id, 'resolvido']]);
  });

  // ─── Desligado, e sem conseguir ler ──────────────────────────────────────

  it('com as compras desligadas, nada sai: o que estava aberto fecha calado, o botão diz por quê, e a tela não lista os avisos', async () => {
    const naTela = async () => (await config.daTela(T)).avisos.filter((a) => a.tipo.startsWith('compra_')).map((a) => [a.tipo, a.regra.ligado, a.obrigatorio]);
    // O do prato que a nota apertou tem a chave dele, e a prova dele (`mister-avisos-lucro-pg.spec.ts`).
    expect(await naTela()).toEqual(TIPOS_DAS_COMPRAS.filter((t) => t !== 'prato_custo').map((t) => [t, true, false]));
    const saiu = await volta('2027-01-12T10:00');
    delete process.env.COMPRAS_PRONTAS;
    expect(await naTela()).toEqual([]);
    expect(textos(await toca(renata, botao(para(saiu, renata), 'Ver a conta')))).toEqual([TEXTOS_DAS_COMPRAS.desligadas]);
    expect([await volta('2027-01-12T10:01'), await abertos()]).toEqual([[], []]);
  });

  it('o que não deu para ler fica como está: não fecha nem lembra; lido de novo, o lembrete sai; passada a hora do pedido, fecha calado', async () => {
    await so(4);
    await volta('2027-01-12T10:00');
    const dosPedidos = jest.spyOn(paraAvisar as any, 'lerPedidos').mockRejectedValue(doBancoFora());
    expect([await volta('2027-01-12T14:00'), await abertos()]).toEqual([[], ['pedir_hoje']]);
    jest.spyOn(paraAvisar as any, 'lojas').mockRejectedValueOnce(doBancoFora());
    expect([await volta('2027-01-12T14:01'), await abertos()]).toEqual([[], ['pedir_hoje']]);
    expect(registros).toHaveLength(2);
    dosPedidos.mockRestore();
    expect(quem(await volta('2027-01-12T14:02'))).toEqual(['Bruna', 'Davi', 'Renata']);
    expect(await volta('2027-01-12T14:03')).toEqual([]);
    jest.spyOn(paraAvisar as any, 'lerPedidos').mockRejectedValue(doBancoFora());
    expect([await volta('2027-01-12T15:01'), await abertos()]).toEqual([[], []]);
  });

  it('na volta de verdade, com todas as fontes de aviso, as compras também estão', async () => {
    await so(4);
    const inteiro: MisterAvisosService = new (MisterAvisosService as any)(...pecas());
    const saiu = await volta('2027-01-12T10:00', { por: inteiro });
    expect(quem(saiu.filter((d) => d.texto.startsWith('🛒')))).toEqual(['Bruna', 'Davi', 'Renata']);
    expect((await abertos()).filter((assunto) => assunto === 'pedir_hoje')).toHaveLength(1);
  });
});
