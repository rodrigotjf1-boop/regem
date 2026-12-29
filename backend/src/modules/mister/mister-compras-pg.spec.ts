import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';

import {
  apagarOsJogos, CIDADE, emailDe, inserir, recusa, semearALojaDoPrototipo, semearOsJogos, type LojaDoPrototipo,
} from '../compras-prontas/compras-prontas.semente.teste-spec';
import { AGORA } from '../compras-prontas/compras-prontas.teste-spec';
import { fotoDeTeste } from '../estoque/destilado.teste-spec';
import { ENTREGAS_DO_DESENHO, lancadaAs, naDoca, type Doca } from '../compras-prontas/entregas/entregas.bancada.teste-spec';
import { TEXTOS_DAS_COMPRAS as TEXTOS } from './mister-compras';
import { abrirOMisterDasCompras, botao, semHora, type MisterDasCompras } from './mister-compras-pg.teste-spec';
import { usuarioDaTela } from './mister-contas.service';
import { botoesDaProposta } from './mister-procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS COMPRAS NA CONVERSA DO MISTER (fase F5) contra Postgres de verdade, com a rede de mentira: nenhuma mensagem sai daqui. O que se prova: a
// mensagem só sai com o "enviar" e o número que a pessoa DIGITOU depois de ver a mensagem inteira, e com o PIN quando a tela o pediria; o que
// mudou no meio aparece antes; botão, "sim", texto encaminhado e a frase de outra pessoa não mandam; a porta confere sozinha a chave, o perfil,
// a loja e a confirmação; e o log e quem não vê valores ficam sem o que não é deles. Os textos estão em `mister-compras.spec.ts`. Tudo inventado.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-compras-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const PIN = '482913';
const TETO = 250_000;
const CIDADE_DAQUI = CIDADE + 6;
/** A promessa de avisar vale porque alguém desta empresa recebe o aviso da resposta (`mister-avisos-compras-pg.spec.ts`). */
const FOI = 'A resposta vai para o seu e-mail: quando ela chegar, marque no Regem. Se não responderem até hoje, às 12:00, eu aviso.';
/** O que nunca vai para o log: o endereço, o contato, o telefone, o dinheiro e o texto da mensagem. */
const NAO_VAI_AO_LOG = /@exemplo\.test|@loja\.test|90000-0000|5500\d{9}|\bCaio\b|\bMarcos\b|\bSônia\b|Bebidas Litoral|R\$|Pedido de compra/;

descrever('as compras na conversa do Mister (Postgres)', () => {
  const [T, V] = [randomUUID(), randomUUID()];
  let m: MisterDasCompras;
  let p: LojaDoPrototipo;
  let doca: Doca;
  /** A presidente; o presidente que ainda não criou o PIN de aprovação; a gerente do Centro, que não vê valores, e o do Norte; quem recebe; e a presidente da empresa ao lado. */
  let [renata, davi, bruna, lia, ana, vera] = [] as unknown as AuthUser[];

  const q = (texto: string, valores: unknown[] = []) => m.q(texto, valores);

  beforeAll(async () => {
    m = await abrirOMisterDasCompras('mister-compras-pg');
    await q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Vizinha de Teste')`, [T, V]);
    p = await semearALojaDoPrototipo(m.daSemente, T, CIDADE_DAQUI);
    await semearOsJogos(m.daSemente, CIDADE_DAQUI);
    renata = await m.pessoa(T, 'Renata', 'presidente', null);
    davi = await m.pessoa(T, 'Davi', 'presidente', null);
    bruna = await m.pessoa(T, 'Bruna', 'gerente', p.centro);
    lia = await m.pessoa(T, 'Lia', 'gerente', p.norte);
    ana = await m.pessoa(T, 'Ana', 'supervisao', p.centro);
    await inserir(m.daSemente, 'unidade', { tenant_id: V, nome: 'Única' });
    vera = await m.pessoa(V, 'Vera', 'presidente', null);
    await m.comEmail(renata, davi, bruna);
    for (const u of [renata, bruna]) await m.comPin(u, PIN, 'girassol na varanda');
    await m.ligar(renata, davi, bruna, lia, vera);
    doca = naDoca(m.daSemente, T, p, () => ana);
  });
  afterAll(async () => {
    if (!m) return;
    await apagarOsJogos(m.daSemente, CIDADE_DAQUI).catch(() => undefined);
    await m.fechar([T, V]);
  });

  // ─── Os passos de cada teste ─────────────────────────────────────────────

  let registros: string[] = [];
  let marca = 0;
  /** Os pedidos prontos da terça às 7h: 4 (Bebidas Litoral, R$ 1.835,40), 5 (Hortifrúti, R$ 402,00) e 6 (Boa Mesa, R$ 2.925,50, acima do teto). */
  let litoral = '';

  beforeEach(async () => {
    process.env.COMPRAS_PRONTAS = '1';
    Object.assign(m.estado, { parado: false, qr: false, agora: AGORA });
    m.ditas.length = m.perguntas.length = m.rede.saidas.length = 0;
    m.rede.noEmail = async () => m.rede.aceito();
    jest.spyOn(global, 'fetch').mockImplementation(m.rede.fetch as any);
    registros = [];
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((x: unknown) => void registros.push(String(x)));
    for (const t of ['mister_proposta', 'mister_enviada', 'mister_tela', 'compra_diferenca', 'compra_envio', 'compra_rascunho', 'compra_cotacao', 'compra_rascunho_loja', 'compra_item', 'compra_lista', 'compra_pin', 'compra_ajuste'])
      await q(`delete from ${t} where tenant_id = $1`, [T]);
    // As notas do protótipo não têm a hora da conferência: só as que o teste recebeu saem.
    await q('delete from recebimento_item where recebimento_id in (select id from recebimento where tenant_id = $1 and conferido_em is not null)', [T]);
    await q('delete from recebimento where tenant_id = $1 and conferido_em is not null', [T]);
    await q('insert into compra_ajuste (tenant_id, ultimo_numero, teto_dia_centavos) values ($1, 3, $2)', [T, TETO]);
    litoral = (await m.s.pedidos.listar(renata, p.centro, AGORA)).pedidos[0].id;
    marca = Number((await q('select coalesce(max(seq), 0) as seq from audit_log where tenant_id = $1', [T]))[0].seq);
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    expect(registros.join('\n')).not.toMatch(NAO_VAI_AO_LOG);
  });

  const consulta = async (u: AuthUser, assunto: string, mais: object = {}) => (await m.chama(u, 'compras_e_fornecedores', { assunto, ...mais })).r;
  const mostra = (u: AuthUser, tipo: string, mais: object = {}, o: { tela?: boolean } = {}) => m.chama(u, 'mensagem_ao_fornecedor', { tipo, ...mais }, o);
  /** A mensagem mostrada a esta pessoa. */
  const mostrado = async (u: AuthUser, ...numeros: number[]): Promise<string> => {
    const { r, ditas } = await mostra(u, 'pedido', { numeros });
    expect(r).toMatchObject({ ok: true, dados: { mostrada: true, rascunhos: numeros } });
    return ditas[0].texto;
  };
  const textos = (x: { ditas: readonly { texto: string }[] }): string[] => x.ditas.map((d) => d.texto);
  const trilha = async () => (await q('select acao from audit_log where tenant_id = $1 and seq > $2 order by seq', [T, marca])).map((x) => x.acao);
  const situacoes = async () => (await m.propostasDe(T)).map((x) => `${x.nivel} ${x.situacao}`);
  const mudar = (id: string, versao: number, embalagens: Record<string, number>) =>
    m.s.pedidos.mudarQuantidades(renata, p.centro, id, { versao, itens: Object.entries(embalagens).map(([chave, n]) => ({ itemId: p.item[chave], embalagens: n })) }, AGORA);
  const mandadas = async (u: AuthUser, texto: string): Promise<string> => semHora(await (await m.digita(u, texto)).fim());

  // ─── A frase digitada ────────────────────────────────────────────────────

  it('a pessoa vê a mensagem inteira, digita "enviar 4", e o pedido sai uma vez só, como ela viu', async () => {
    const { r, ditas: [d, ...outras] } = await mostra(renata, 'pedido', { fornecedor: 'Bebidas Litoral' });
    expect(outras).toEqual([]);
    expect(r).toMatchObject({ ok: true, dados: { mostrada: true, rascunhos: [4], para: ['Bebidas Litoral'] } });
    expect(d.botoes).toBeUndefined();
    expect(d.texto).toMatch(/^\*Rascunho 4: pedido para Bebidas Litoral\*\nCentro\n\nVai para Caio, por e-mail, em litoral@exemplo\.test\.\n/);
    expect(d.texto).toMatch(/Dá R\$ 1\.835,40, pelos preços da última nota\.\nTeto do dia: cabe\..*\n\nPara mandar, digite \*enviar 4\*\.$/);
    expect(m.rede.saidas).toEqual([]);

    const x = await m.digita(renata, 'Enviar 4.');
    expect(x.fez).toBe('enviar_digitado');
    expect(semHora(await x.fim())).toBe(`✅ Feito às HH:MM. Mandado para Caio, por e-mail. ${FOI}`);
    expect(m.perguntas).toEqual([]);
    expect(m.rede.saidas).toEqual([expect.objectContaining({ por: 'email', para: 'litoral@exemplo.test', responderPara: emailDe(renata) })]);
    // O texto é o que ela leu, com a assinatura que o e-mail do Regem põe embaixo.
    const [vai] = m.rede.saidas[0].texto.split('\n\nEsta mensagem saiu pelo Regem');
    expect(vai).toContain('• Refrigerante em lata: 25 fardos de 12 latas');
    expect(d.texto).toContain(vai);
    expect(await situacoes()).toEqual(['botao feita']);
    expect(await trilha()).toEqual(['mister_proposta_autorizada', 'mister_proposta_executada', 'marcou_pedido_enviado', 'mandou_pedido_ao_fornecedor', 'mister_proposta_feita']);

    // De novo, a frase cai no pedido que já foi: nada sai outra vez.
    const denovo = await m.digita(renata, 'enviar 4');
    expect([denovo.fez, m.rede.saidas.length]).toEqual(['enviar_digitado', 1]);
    expect(textos(denovo)).toEqual(['Já foi enviado ao fornecedor. Ele está em Estoque › Pedidos.']);
  });

  it('acima do teto, a frase leva à página do PIN de aprovação: o errado não manda, e repetir a frase não troca o link', async () => {
    expect(await mostrado(renata, 6)).toMatch(/PIN/);
    const { fez, ditas: [link, ...outras] } = await m.digita(renata, 'enviar 6');
    expect([fez, outras]).toEqual(['enviar_digitado', []]);
    expect(link.texto).toMatch(/^Vou fazer:\nMandar o rascunho 6 ao fornecedor\.\n• Distribuidora Boa Mesa: Sônia, por e-mail, em mesa@exemplo\.test\n/);
    expect(link.texto).toMatch(/\n\nConfirme no Regem com o seu PIN de aprovação\. O pedido vale até \d\d:\d\d\.$/);
    expect(await m.pagina(link)).toMatchObject({ estado: 'proposta', titulo: 'Mandar o rascunho 6 ao fornecedor?', valor: 2925.5, botao: 'Mandar', pin: { tipo: 'aprovacao' } });
    expect(await m.digitaOPin(renata, link, '111222')).toMatch(/PIN/);
    expect(textos(await m.digita(renata, 'enviar 6'))).toEqual([expect.stringMatching(/^Falta só o seu PIN: abra o botão que mandei logo acima\. Ele vale até \d\d:\d\d\.$/)]);
    expect([await situacoes(), m.rede.saidas]).toEqual([['pin proposta'], []]);

    expect(semHora(await m.digitaOPin(renata, link, PIN))).toBe(`✅ Feito às HH:MM. Mandado para Sônia, por e-mail. ${FOI}`);
    expect(m.rede.saidas.map((x) => x.para)).toEqual(['mesa@exemplo.test']);
    expect(await trilha()).toEqual(expect.arrayContaining(['mister_proposta_pin_errado', 'mandou_pedido_ao_fornecedor', 'mister_proposta_feita']));
  });

  it('quem ainda não criou o PIN de aprovação lê onde se cria, e nada anda', async () => {
    await mostrado(davi, 6);
    expect(textos(await m.digita(davi, 'enviar 6'))).toEqual([TEXTOS.semPin('enviar 6')]);
    expect([await situacoes(), m.rede.saidas]).toEqual([['botao proposta'], []]);
  });

  it('o que mudou depois de mostrado aparece antes: a quantidade, e o contato, que passa a pedir o PIN', async () => {
    await mostrado(renata, 4);
    await mudar(litoral, 1, { refri: 20 });
    const [denovo] = textos(await m.digita(renata, 'enviar 4'));
    expect(denovo).toMatch(new RegExp(`^${TEXTOS.mudou}\\n\\n\\*Rascunho 4`));
    expect(denovo).toContain('• Refrigerante em lata: 20 fardos de 12 latas');
    expect(m.rede.saidas).toEqual([]);

    await q(`update fornecedor set email = 'outro@exemplo.test' where id = $1`, [p.fornecedor.litoral]);
    const [comOutro] = textos(await m.digita(renata, 'enviar 4'));
    expect(comOutro).toContain('em outro@exemplo.test.');
    expect(m.rede.saidas).toEqual([]);
    await q(`update fornecedor set email = 'litoral@exemplo.test' where id = $1`, [p.fornecedor.litoral]);
    expect(textos(await m.digita(renata, 'enviar 4'))).toEqual([expect.stringMatching(new RegExp(`^${TEXTOS.mudou}`))]);
    expect(await mandadas(renata, 'enviar 4')).toMatch(/^✅ Feito/);
    expect(m.rede.saidas).toEqual([expect.objectContaining({ para: 'litoral@exemplo.test', texto: expect.stringContaining('20 fardos') })]);
  });

  it('mudou entre a frase e a saída: nada é mandado, e a pessoa lê por quê', async () => {
    await mostrado(renata, 4);
    const daPorta = m.s.envios.mandarPelaProposta.bind(m.s.envios);
    jest.spyOn(m.s.envios, 'mandarPelaProposta').mockImplementationOnce(async (...x) => {
      await mudar(litoral, 1, { refri: 20 });
      return daPorta(...x);
    });
    expect(await mandadas(renata, 'enviar 4')).toBe(`Não deu: ${TEXTOS.mudouNoMeio}`);
    expect([await situacoes(), m.rede.saidas]).toEqual([['botao nao_deu'], []]);
  });

  it('a mesma frase duas vezes ao mesmo tempo manda uma vez', async () => {
    await mostrado(renata, 4);
    const duas = await Promise.all([m.digita(renata, 'enviar 4'), m.digita(renata, 'enviar 4')]);
    expect(duas.map((x) => x.fez)).toEqual(['enviar_digitado', 'enviar_digitado']);
    await duas[0].fim();
    expect(m.rede.saidas).toHaveLength(1);
    expect((await trilha()).filter((a) => a === 'mandou_pedido_ao_fornecedor')).toHaveLength(1);
  });

  it('venceu esperando: a frase mostra a mensagem de novo, e só a próxima manda', async () => {
    await mostrado(renata, 4);
    await q(`update mister_proposta set vence_em = now() - interval '1 minute' where tenant_id = $1`, [T]);
    expect(textos(await m.digita(renata, 'enviar 4'))).toEqual([expect.stringMatching(new RegExp(`^${TEXTOS.confira}\\n\\n\\*Rascunho 4`))]);
    expect(m.rede.saidas).toEqual([]);
    expect(await mandadas(renata, 'enviar 4')).toMatch(/^✅ Feito/);
  });

  // ─── O que não manda ─────────────────────────────────────────────────────

  it('só a frase sozinha, digitada por quem viu, é resposta: o resto segue como conversa, e nada sai', async () => {
    // Ninguém pediu esta frase a ela.
    expect((await m.digita(renata, 'enviar 4')).fez).toBe('pergunta');
    await mostrado(renata, 4);
    for (const texto of ['pode mandar o 4', 'sim', '1', 'enviar 5', 'enviar o 4']) expect([texto, (await m.digita(renata, texto)).fez]).toEqual([texto, 'pergunta']);
    expect((await m.digita(renata, 'enviar 4', { encaminhada: true })).fez).toBe('pergunta');
    // Outra pessoa da empresa, que não viu, e a presidente de outra empresa.
    for (const u of [bruna, davi, vera]) expect([u.nome, (await m.digita(u, 'enviar 4')).fez]).toEqual([u.nome, 'pergunta']);
    expect(m.perguntas).toHaveLength(10);
    // A conferência fiscal usa a mesma frase, com a quantidade de produtos: a resposta é à última que pediu.
    await m.avisa(renata, 'São 4 produtos com o mesmo código. Para corrigir, digite *enviar 4*.');
    expect((await m.digita(renata, 'enviar 4')).fez).toBe('pergunta');
    expect([await situacoes(), m.rede.saidas]).toEqual([['botao proposta'], []]);
  });

  it('o botão de autorizar não vale aqui, nem com o id montado à mão', async () => {
    await mostrado(renata, 4);
    const [{ id }] = await m.propostasDe(T);
    const [sim, nao] = botoesDaProposta(id);
    expect(textos(await m.toca(renata, sim.id))).toEqual([TEXTOS.digite('enviar 4')]);
    expect([await situacoes(), m.rede.saidas]).toEqual([['botao proposta'], []]);
    // Desistir vale: fecha o que esperava, e a frase só mostra a mensagem de novo.
    await m.toca(renata, nao.id);
    expect(await situacoes()).toEqual(['botao recusada']);
    expect(textos(await m.digita(renata, 'enviar 4'))).toEqual([expect.stringMatching(new RegExp(`^${TEXTOS.confira}`))]);
    expect(m.rede.saidas).toEqual([]);
  });

  it('com a chave desligada, ou com o Mister parado, a frase não é tratada; o que já estava autorizado não sai', async () => {
    await mostrado(renata, 4);
    delete process.env.COMPRAS_PRONTAS;
    expect((await m.digita(renata, 'enviar 4')).fez).toBe('pergunta');
    expect((await consulta(renata, 'pedidos')).dados).toEqual({ erro: TEXTOS.desligadas });
    expect((await mostra(renata, 'pedido', { numeros: [4] })).r.dados).toEqual({ erro: TEXTOS.desligadas });
    process.env.COMPRAS_PRONTAS = '1';
    m.estado.parado = true;
    expect((await m.digita(renata, 'enviar 4')).fez).toBe('mister_parado');
    expect(await m.digitaNaTela(renata, 'enviar 4')).toBeNull();
    m.estado.parado = false;

    const daPorta = m.s.envios.mandarPelaProposta.bind(m.s.envios);
    jest.spyOn(m.s.envios, 'mandarPelaProposta').mockImplementationOnce((...x) => {
      delete process.env.COMPRAS_PRONTAS;
      return daPorta(...x);
    });
    expect(await mandadas(renata, 'enviar 4')).toMatch(/^Não deu: o pedido pronto ainda não está ligado/);
    expect(m.rede.saidas).toEqual([]);
  });

  it('o banco falhou no meio: a pessoa lê que nada foi, e o log não leva a consulta', async () => {
    /** Como o Drizzle o dá: a consulta e os valores na mensagem, e o motivo na causa. */
    const doBanco = () =>
      Object.assign(new Error('Failed query: select … params: litoral@exemplo.test,Caio'), { cause: Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }) });
    await mostrado(renata, 4);
    jest.spyOn(m.s.envios, 'previa').mockRejectedValueOnce(doBanco());
    expect(textos(await m.digita(renata, 'enviar 4'))).toEqual([TEXTOS.falhou]);
    jest.spyOn(m.s.envios, 'previa').mockRejectedValueOnce(doBanco());
    expect((await mostra(renata, 'pedido', { numeros: [4] })).r.dados).toEqual({ erro: TEXTOS.naoLi });
    jest.spyOn(m.s.envios, 'mandarPelaProposta').mockRejectedValueOnce(doBanco());
    expect(await mandadas(renata, 'enviar 4')).toBe(`Não deu: ${TEXTOS.naoConfirmado}`);
    expect(registros).toHaveLength(3);
    expect(m.rede.saidas).toEqual([]);
  });

  // ─── O aviso, a tela e a sessão com PIN ──────────────────────────────────

  it('o aviso que já mostrou o pedido, linha por linha, basta; faltando uma, a mensagem inteira vem antes', async () => {
    const linhas = ['• Cerveja long neck: 7 caixas de 24 garrafas', '• Refrigerante em lata: 25 fardos de 12 latas'];
    const aviso = (quais: readonly string[]) => `O pedido para Bebidas Litoral precisa sair hoje até as 15:00. É o rascunho 4.\n${quais.join('\n')}\n\nPara mandar, digite *enviar 4*.`;
    await m.avisa(renata, aviso(linhas.slice(0, 1)));
    expect(textos(await m.digita(renata, 'enviar 4'))).toEqual([expect.stringMatching(new RegExp(`^${TEXTOS.confira}`))]);
    expect(m.rede.saidas).toEqual([]);

    await q('delete from mister_proposta where tenant_id = $1', [T]);
    await m.avisa(renata, aviso(linhas));
    expect(await mandadas(renata, 'enviar 4')).toMatch(/^✅ Feito/);
    expect(m.rede.saidas).toHaveLength(1);
  });

  it('pela tela do Regem: a mensagem, a frase e o desfecho ficam nela, e o WhatsApp não recebe nada', async () => {
    const { ditas: [d] } = await mostra(renata, 'pedido', { numeros: [4] }, { tela: true });
    expect(d.texto).toMatch(/^\*Rascunho 4/);
    const respostas = await m.digitaNaTela(renata, 'enviar 4');
    expect(respostas?.map((x) => semHora(x.texto))).toEqual([`✅ Feito às HH:MM. Mandado para Caio, por e-mail. ${FOI}`]);
    expect(m.rede.saidas).toHaveLength(1);
    expect(m.ditas).toEqual([]);

    // Mostrada na tela, vale digitar no celular; e a que pede o PIN volta com a autorização, sem endereço nenhum.
    await mostra(renata, 'pedido', { numeros: [5] }, { tela: true });
    await q('update compra_ajuste set teto_dia_centavos = 1 where tenant_id = $1', [T]);
    const naTela = await m.digitaNaTela(renata, 'enviar 5');
    expect(naTela).toEqual([expect.objectContaining({ proposta: expect.any(String), texto: expect.stringContaining('Mandar o rascunho 5') })]);
    expect((await m.digita(renata, 'enviar 5')).fez).toBe('enviar_digitado');
    expect(m.rede.saidas).toHaveLength(1);
  });

  it('com a sessão que pede o PIN, nada de compra é dito nem mandado antes dela', async () => {
    const e = await m.escopo(renata);
    for (const nome of ['compras_e_fornecedores', 'mensagem_ao_fornecedor'] as const) {
      const r = await m.compras.atender(nome, { ...e, pinPendente: true }, { assunto: 'pedidos', tipo: 'pedido', numeros: [4] }, { atual: null, nome: 'todas' }, AGORA);
      expect(r).toMatchObject({ ok: false, dados: { erro: expect.stringContaining('confirme antes o seu PIN') } });
    }
    await mostrado(renata, 4);
    const antes = m.ditas.length;
    jest.spyOn(m.propostas, 'sessaoPendente').mockResolvedValueOnce(true);
    expect((await m.digita(renata, 'enviar 4')).fez).toBe('enviar_digitado');
    expect([m.ditas.length - antes, m.rede.saidas, await situacoes()]).toEqual([0, [], ['botao proposta']]);
  });

  // ─── A gerente ───────────────────────────────────────────────────────────

  it('a gerente manda o que cabe no teto; o que passa vai para o presidente, por um botão, e ela não lê valor nenhum', async () => {
    const lido: unknown[] = [];
    for (const assunto of ['pedidos', 'diferencas', 'fornecedores']) lido.push((await consulta(bruna, assunto)).dados);
    lido.push((await consulta(bruna, 'pedidos', { fornecedor: 'Bebidas Litoral' })).dados);
    for (const assunto of ['precos', 'cotacoes']) {
      const r = await consulta(bruna, assunto);
      expect(r).toMatchObject({ ok: false, dados: { erro: expect.stringContaining('não vê valores em reais') } });
    }
    await mostrado(bruna, 5);
    expect(await mandadas(bruna, 'enviar 5')).toBe(`✅ Feito às HH:MM. Mandado para Marcos, por e-mail. ${FOI}`);
    const { r, ditas: [d] } = await mostra(bruna, 'pedido', { numeros: [6] });
    expect(r).toMatchObject({ ok: true, dados: { mostrada: false } });
    lido.push(r.dados, m.ditas);
    expect(JSON.stringify(lido)).not.toMatch(/R\$|valor|centavos/i);

    expect(d.texto).toMatch(/^O rascunho 6, para Distribuidora Boa Mesa: /);
    const pedir = botao(d, 'Pedir ao presidente');
    expect(textos(await m.toca(bruna, pedir))).toEqual([TEXTOS.pediuAoPresidente]);
    expect(await q('select pediu_por_nome as quem from compra_rascunho where tenant_id = $1 and pediu_em is not null', [T])).toEqual([{ quem: 'Bruna' }]);
    expect((await trilha()).filter((a) => a === 'pediu_ao_presidente')).toHaveLength(1);
    // O botão com o id de outra loja, ou de outra empresa, não acha nada.
    expect(textos(await m.toca(lia, pedir))).toEqual([expect.stringContaining('não')]);
    await m.toca(vera, pedir);
    expect((await trilha()).filter((a) => a === 'pediu_ao_presidente')).toHaveLength(1);

    // Pela conexão por QR Code não há botão: ela lê onde pedir.
    m.estado.qr = true;
    const semBotao = await mostra(bruna, 'pedido', { numeros: [6] });
    expect(semBotao).toMatchObject({ ditas: [], r: { ok: false, dados: { erro: expect.stringContaining(TEXTOS.pedirPelaTela) } } });
  });

  it('cada um só acha os rascunhos da loja dele, e da empresa dele', async () => {
    const quais = async (u: AuthUser, numeros: number[]) => {
      const e = await m.escopo(u);
      return (await m.s.envios.acharPelosNumeros(usuarioDaTela(e), e.presa, numeros)).map((x) => x.numero);
    };
    expect(await quais(renata, [5, 4, 9])).toEqual(expect.arrayContaining([4, 5]));
    expect([await quais(bruna, [4]), await quais(lia, [4]), await quais(vera, [4])]).toEqual([[4], [], []]);
    expect((await mostra(lia, 'pedido', { numeros: [4] })).r.dados).toEqual({ erro: TEXTOS.naoAchei([4]) });
    expect(JSON.stringify((await consulta(lia, 'pedidos')).dados)).not.toContain('Bebidas Litoral');
    // O nome que serve a dois, e o que não serve a nenhum: a IA recebe os nomes, e nada é mostrado.
    const dois = await mostra(renata, 'pedido', {});
    expect(dois).toMatchObject({ ditas: [], r: { ok: true, dados: expect.not.objectContaining({ mostrada: true }) } });
    expect(JSON.stringify(dois.r.dados)).toMatch(/Bebidas Litoral.*Hortifrúti Vale Verde.*Distribuidora Boa Mesa/);
    expect(m.ditas).toEqual([]);
  });

  // ─── A porta ─────────────────────────────────────────────────────────────

  describe('a porta do envio, sem a conversa', () => {
    const porta = (u: AuthUser, id: string) => m.s.envios.mandarPelaProposta(u, id, AGORA);
    const daTela = async (u: AuthUser): Promise<AuthUser> => usuarioDaTela(await m.escopo(u));
    /** A proposta no ponto em que a execução a deixa: confirmada por esta pessoa. */
    const emExecucao = (id: string, u: AuthUser, nivel: 'botao' | 'pin' = 'botao') =>
      q(
        `update mister_proposta set situacao = 'executando', nivel = $3, autorizada_por = $2::uuid, respondida_em = '2026-12-28T10:00:00Z',
                parametros = parametros || jsonb_build_object('colaboradorId', $2::text) where id = $1`,
        [id, u.colaboradorId, nivel],
      );

    it('confere sozinha a chave, o perfil, a confirmação e a loja; e a mesma confirmação não manda duas vezes', async () => {
      const [r, d, b, l, v] = await Promise.all([renata, davi, bruna, lia, vera].map(daTela));
      await mostrado(renata, 4);
      const [{ id }] = await m.propostasDe(T);
      // Só mostrada; e depois, confirmada, mas por ela.
      await recusa(porta(r, id), 'NAO_CONFIRMADA');
      await emExecucao(id, renata);
      for (const outro of [d, b, v]) await recusa(porta(outro, id), 'NAO_CONFIRMADA');
      await recusa(porta(r, randomUUID()), 'NAO_CONFIRMADA');
      await recusa(porta({ ...r, categoria: 'supervisao' } as AuthUser, id), 'NAO_MANDA');
      await recusa(porta({ ...b, permissoes: { estoque: { ver: true } } } as AuthUser, id), 'NAO_MANDA');
      delete process.env.COMPRAS_PRONTAS;
      await recusa(porta(r, id), 'COMPRAS_DESLIGADAS');
      await recusa(m.s.envios.acharPelosNumeros(r, null, [4]), 'COMPRAS_DESLIGADAS');
      process.env.COMPRAS_PRONTAS = '1';
      // A mensagem é do Centro, e ele é do Norte: nem com a confirmação no nome dele.
      await emExecucao(id, lia);
      await recusa(porta(l, id), 'OUTRA_LOJA');
      expect(m.rede.saidas).toEqual([]);

      await emExecucao(id, renata);
      const foi = await porta(r, id);
      expect(foi).toMatchObject({ repetido: false, porEmail: true, responderAte: 'hoje, às 12:00', envios: [expect.objectContaining({ numero: 4, situacao: 'mandado' })] });
      expect(await porta(r, id)).toMatchObject({ repetido: true, envios: [expect.objectContaining({ numero: 4 })] });
      expect(m.rede.saidas).toHaveLength(1);
      await recusa(m.s.envios.acharPelosNumeros({ ...r, categoria: 'supervisao' } as AuthUser, null, [4]), 'NAO_MANDA');
    });

    it('a frase não serve no lugar do PIN; e o texto guardado que alguém mexeu não sai', async () => {
      const r = await daTela(renata);
      await mostrado(renata, 6);
      const [{ id }] = await m.propostasDe(T);
      await emExecucao(id, renata);
      await recusa(porta(r, id), 'FALTA_PIN');
      await emExecucao(id, renata, 'pin');
      expect(await porta(r, id)).toMatchObject({ repetido: false, envios: [expect.objectContaining({ numero: 6, situacao: 'mandado' })] });

      await mostrado(renata, 5);
      const { id: outra } = (await m.propostasDe(T)).at(-1);
      await emExecucao(outra, renata, 'pin');
      await q(`update mister_proposta set parametros = jsonb_set(parametros, '{itens,0,para}', '"alguem@exemplo.test"') where id = $1`, [outra]);
      await recusa(porta(r, outra), 'CONTATO_MUDOU');
      expect(m.rede.saidas).toHaveLength(1);
    });
  });

  // ─── A cotação, a cobrança e os recados ──────────────────────────────────

  it('a cotação: os dois textos numa frase só, com o PIN; a que já foi não se cria de novo', async () => {
    // Em "todas as lojas", a cotação pergunta de qual; o que ela não sabe, também, e nada é criado.
    expect((await mostra(renata, 'cotacao', { insumo: 'muçarela' })).r.dados).toEqual({ erro: TEXTOS.qualLoja(['Centro', 'Norte']) });
    const doCentro = (mais: object) => mostra(renata, 'cotacao', { loja: 'Centro', insumo: 'muçarela', ...mais });
    expect((await doCentro({ insumo: 'pistache' })).r.dados).toEqual({ erro: TEXTOS.semInsumo('pistache') });
    expect((await doCentro({ quantidade: 'bastante' })).r.dados).toEqual({ erro: expect.stringContaining('Pergunte quanto cotar de Muçarela') });
    expect((await doCentro({ aQuem: ['Casa do Queijo'] })).r.dados).toMatchObject({ erro: expect.stringContaining('Casa do Queijo'), fornecedores: expect.arrayContaining(['Queijos da Serra']) });
    expect(Number((await q('select count(*) as n from compra_cotacao where tenant_id = $1', [T]))[0].n)).toBe(0);

    const { r, ditas: [d] } = await doCentro({ quantidade: '40 kg', aQuem: ['Dois Irmãos', 'queijos da serra'] });
    expect(r).toMatchObject({ ok: true, dados: { mostrada: true, rascunhos: [7, 8], para: ['Laticínios Dois Irmãos', 'Queijos da Serra'] } });
    expect(d.texto).toMatch(/^\*Rascunhos 7 e 8: cotação\*\nCentro\n\n7\. Laticínios Dois Irmãos: Rute, por e-mail, em irmaos@exemplo\.test\.\n8\. Queijos da Serra: Élcio, por e-mail/);
    expect(d.texto).toMatch(/Para mandar, digite \*enviar 7 e 8\*\.$/);
    const { ditas: [link] } = await m.digita(renata, 'enviar 8 e 7');
    expect(semHora(await m.digitaOPin(renata, link, PIN))).toBe(`✅ Feito às HH:MM. Mandado para Rute, por e-mail e Élcio, por e-mail. ${FOI}`);
    expect(m.rede.saidas.map((x) => x.para).sort()).toEqual(['irmaos@exemplo.test', 'queijos@exemplo.test']);

    const denovo = await doCentro({});
    expect(denovo).toMatchObject({ ditas: [], r: { ok: true, dados: { jaMandada: expect.any(String) } } });
    expect(Number((await q('select count(*) as n from compra_cotacao where tenant_id = $1', [T]))[0].n)).toBe(1);
  });

  it('a cobrança do que veio a menos sai só pelo presidente, sempre com o PIN, com a foto junto', async () => {
    const foto = fotoDeTeste(T);
    m.fotos.guardadas.set(foto, { buffer: Buffer.alloc(4_000, 1), mime: 'image/jpeg' });
    await doca.nota('horti', '2027-01-11T09:41', [{ item: 'tomate', pediu: 60, veio: 48, motivo: 'parcial', foto }], { nota: '4.812' });
    const { r, ditas: [d] } = await mostra(renata, 'cobranca', { fornecedor: 'Hortifrúti' });
    expect(r).toMatchObject({ ok: true, dados: { mostrada: true, rascunhos: [7] } });
    expect(d.texto).toMatch(/^\*Rascunho 7: cobrança para Hortifrúti Vale Verde\*/);
    expect(d.texto).toMatch(/Crédito pedido: R\$ 96,00\.\nVai junto: a foto e o número da nota\./);

    // A gerente vê o que chegou, sem o valor; a cobrança é do presidente.
    const dela = await consulta(bruna, 'diferencas', { fornecedor: 'Hortifrúti' });
    expect(JSON.stringify(dela.dados)).toMatch(/2 caixas a menos/);
    expect(JSON.stringify(dela.dados)).not.toContain('R$');
    expect((await mostra(bruna, 'cobranca', { fornecedor: 'Hortifrúti' })).r).toMatchObject({ ok: false, dados: { erro: expect.any(String) } });

    const { ditas: [link] } = await m.digita(renata, 'enviar 7');
    expect(semHora(await m.digitaOPin(renata, link, PIN))).toBe(`✅ Feito às HH:MM. Mandado para Marcos, por e-mail. ${FOI}`);
    expect(m.rede.saidas).toEqual([expect.objectContaining({ para: 'horti@exemplo.test', anexos: [expect.objectContaining({ mime: 'image/jpeg' })] })]);
    expect(JSON.stringify((await consulta(renata, 'diferencas', { fornecedor: 'Hortifrúti' })).dados)).toMatch(/Cobrad/);
  });

  it('os recados: a licença, e a outra hora para quem costuma atrasar', async () => {
    const licenca = await mostra(renata, 'licenca', { fornecedor: 'Distribuidora Boa Mesa' });
    expect(licenca.r).toMatchObject({ ok: true, dados: { mostrada: true, rascunhos: [7] } });
    expect(licenca.ditas[0].texto).toMatch(/licença/);

    for (const [dia, tarde] of ENTREGAS_DO_DESENHO.horti) await doca.nota('horti', `${dia}T${lancadaAs('horti', tarde)}`, [{ item: 'alface', pediu: 12, veio: 12 }]);
    const { r, ditas: [d] } = await mostra(renata, 'outra_hora', { fornecedor: 'Hortifrúti' });
    expect(r).toMatchObject({ ok: true, dados: { rascunhos: [8] } });
    expect(d.texto).toMatch(/07:00/);
    expect((await mostra(renata, 'outra_hora', {})).r.dados).toEqual({ erro: 'Diga de qual fornecedor.' });
    expect((await m.digita(renata, 'enviar 8')).fez).toBe('enviar_digitado');
    await m.ateSair('o recado', () => (m.ditas.some((x) => x.link || /Feito às/.test(x.texto)) ? true : undefined));
  });

  it('cada assunto lê do serviço da tela, na loja e com o acesso de quem perguntou', async () => {
    const dados = async (assunto: string, mais: object = {}) => JSON.stringify((await consulta(renata, assunto, mais)).dados);
    expect(await dados('pedidos')).toMatch(/Bebidas Litoral.*Hortifrúti Vale Verde.*Distribuidora Boa Mesa/);
    expect(await dados('pedidos', { fornecedor: 'Bebidas Litoral' })).toMatch(/25 fardos/);
    expect(await dados('pedidos', { numero: 5 })).toMatch(/Tomate/);
    expect(await dados('precos', { loja: 'Centro' })).toMatch(/Muçarela/);
    expect(await dados('precos', { loja: 'Centro', insumo: 'muçarela' })).toMatch(/R\$ 39,90/);
    expect(await dados('fornecedores', { fornecedor: 'Bebidas Litoral' })).toMatch(/Caio/);
    expect((await consulta(renata, 'cardapio')).ok).toBe(false);
    // O mesmo insumo na loja que nunca o comprou.
    expect(await dados('precos', { loja: 'Norte' })).not.toMatch(/Muçarela/);
  });
});
