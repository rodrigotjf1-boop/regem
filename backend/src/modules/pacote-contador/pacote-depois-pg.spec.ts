import { randomUUID } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigo, PIN, PIN_ERRADO, recusou, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { as, DEZEMBRO, montarPacote, type CasaDoPacote } from './pacote-banco.teste-spec';
import type { MesDoGerente, MesDoPresidente } from './pacote-mes.service';
import { resumoDe } from './pacote.link';
import type { Cuida } from './pacote.partes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que o presidente faz em volta do envio, contra o Postgres: pedir à gerência antes dele e, depois, mandar outro link, cobrar o recibo e responder o que o
// escritório perguntou. A página do escritório é de outra spec: aqui a pergunta e o recibo entram direto no banco.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(240_000);

type Pessoa = { id: string; email: string; whatsapp: string };

comBanco('em volta do envio (Postgres)', () => {
  const p = montarPacote('pacote_depois');
  const { q, mes, envio, loja, correio } = p;
  const logs: string[] = [];

  const naTela = async (casa: CasaDoPacote, u: AuthUser = casa.paulo): Promise<MesDoPresidente> => (await mes.ver(u, null, {})) as MesDoPresidente;
  const um = async (texto: string, ...params: unknown[]): Promise<any> => (await q(texto, params))[0];
  const naVez = (casa: CasaDoPacote) => (c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pacote:${casa.t}`]);
  const mandarOMes = async (casa: CasaDoPacote): Promise<void> => {
    const { envio: previsto } = await naTela(casa);
    await envio.mandar(casa.paulo, DEZEMBRO, { chave: randomUUID(), versao: previsto!.versao, pin: PIN, confirmacao: previsto!.digite });
    correio.limpar();
  };
  /** Uma empresa com uma venda, quem recebe e, se for o caso, o mês já mandado. */
  const pequena = async (quem: [string, Cuida][], mandado = true): Promise<{ casa: CasaDoPacote; pessoas: Pessoa[]; mesId: string }> => {
    const casa = await p.novaEmpresa();
    const pessoas: Pessoa[] = [];
    for (const [nome, cuida] of quem) pessoas.push(await casa.recebe(nome, cuida));
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    if (mandado) await mandarOMes(casa);
    return { casa, pessoas, mesId: (await um('select id::text as id from pacote_mes where tenant_id = $1', casa.t))?.id };
  };
  const links = (casa: CasaDoPacote, pessoa: Pessoa): Promise<any[]> =>
    q(`select id::text as id, tipo, partes, parado_porque as parado, link_hash as link, to_char(vale_ate, 'YYYY-MM-DD') as ate from pacote_envio where tenant_id = $1 and pessoa_id = $2 order by criado_em`, [casa.t, pessoa.id]);
  const confirmou = (casa: CasaDoPacote, mesId: string, pessoa: Pessoa) =>
    q(`insert into pacote_recibo (tenant_id, mes_id, pessoa_id, envio_id) select tenant_id, mes_id, pessoa_id, id from pacote_envio where tenant_id = $1 and mes_id = $2 and pessoa_id = $3 and parado_em is null`, [casa.t, mesId, pessoa.id]);

  beforeAll(async () => {
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((...a: unknown[]) => void logs.push(JSON.stringify(a)));
    await p.subir();
  });
  afterAll(async () => {
    await p.descer();
    jest.restoreAllMocks();
  });
  beforeEach(() => {
    logs.length = 0;
    correio.limpar();
  });

  describe('mandar outro link', () => {
    const outro = (casa: CasaDoPacote, corpo: unknown, u: AuthUser = casa.paulo) => envio.outroLink(u, DEZEMBRO, corpo);
    /** O que a tela manda: a pessoa e as partes que ela mostrou. */
    const toque = async (casa: CasaDoPacote, pessoa: Pessoa, x: Record<string, unknown> = {}) => {
      const { mandado } = await naTela(casa);
      const partes = mandado!.pessoas.find((y) => y.id === pessoa.id)?.outro?.partes ?? mandado!.faltaMandar.find((y) => y.id === pessoa.id)?.partes;
      return { chave: randomUUID(), pessoaId: pessoa.id, partes, ...x };
    };

    it('o anterior para, o novo leva as mesmas partes, sem PIN e sem ler o mês de novo', async () => {
      const { casa, pessoas: [rita, paulo] } = await pequena([['Rita Moraes', 'fiscal'], ['Paulo Siqueira', 'folha']]);
      const [arquivos, corpo] = [await q('select sha256, feito_em from pacote_arquivo where tenant_id = $1 order by id', [casa.t]), await toque(casa, rita)];
      const ler = jest.spyOn(p.fontes, 'ler');
      const r = await outro(casa, corpo);
      expect(ler).not.toHaveBeenCalled();
      ler.mockRestore();
      expect(r).toEqual({ mes: DEZEMBRO, frase: 'Link novo mandado a Rita. O anterior não abre mais.', links: [{ pessoaId: rita.id, nome: 'Rita Moraes', recado: null }] });
      const [velho, novo, ...resto] = await links(casa, rita);
      expect([velho.tipo, velho.parado, novo.tipo, novo.parado, novo.partes, novo.ate, resto]).toEqual(['mes', 'outro', 'outro', null, velho.partes, '2027-01-11', []]);
      expect([novo.link === velho.link, novo.link]).toEqual([false, resumoDe(correio.enderecoPara(rita.email))]);
      expect([correio.emails.length, correio.doEmail(rita.email).assunto, (await links(casa, paulo)).length]).toEqual([1, 'Link novo do pacote de dezembro de Rede de Teste', 1]);
      expect(await q('select sha256, feito_em from pacote_arquivo where tenant_id = $1 order by id', [casa.t])).toEqual(arquivos);

      // O mesmo toque responde o mesmo; a chave dele não serve para mais nada.
      expect(await outro(casa, corpo)).toEqual(r);
      for (const torto of [{ ...corpo, pessoaId: paulo.id }, { ...corpo, partes: ['vendas'] }]) await expect(outro(casa, torto)).rejects.toMatchObject(codigo('CHAVE_USADA'));
      const doMes = await um('select chave::text as chave from pacote_mes where tenant_id = $1', casa.t);
      await expect(outro(casa, { ...corpo, chave: doMes.chave })).rejects.toMatchObject(codigo('CHAVE_USADA'));
      expect([(await links(casa, rita)).length, correio.emails.length, p.auditou(casa.t, 'pacote_contador_link').map((a) => a.detalhe)]).toEqual([2, 1, [{ mes: DEZEMBRO }]]);
    });

    it('quem entrou na lista depois do envio recebe com o PIN; a parte que não tinha ido a ninguém vai como está agora', async () => {
      const { casa, pessoas: [paulo] } = await pequena([['Paulo Siqueira', 'folha']]);
      const rita = await casa.recebe('Rita Moraes', 'fiscal');
      await casa.noBalcao(casa.centro, '2026-12-20', '12:00', 60, 'dinheiro');
      const antes = await naTela(casa);
      expect([antes.soma!.venda.centavos, antes.mandado!.faltaMandar.map((x) => [x.nome, x.partes])]).toEqual([4_000, [['Rita Moraes', ['vendas', 'bebida', 'estoque', 'areceber']]]]);
      const corpo = await toque(casa, rita);
      await expect(outro(casa, corpo)).rejects.toMatchObject(codigo('PIN_FORMATO'));
      await expect(outro(casa, { ...corpo, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO', { restam: 4 }));
      expect(correio.emails).toEqual([]);

      const r = await outro(casa, { ...corpo, pin: PIN });
      expect(r.frase).toBe('Mandado a Rita.');
      expect(correio.doEmail(rita.email).texto).toContain('O pacote de dezembro de 2026 está na sua página: vendas do mês, bebida de revenda, contagem de 31/12 e vendido e não recebido.');
      expect((await links(casa, rita)).map((x) => [x.tipo, x.partes])).toEqual([['mes', ['vendas', 'bebida', 'estoque', 'areceber']]]);
      // O que ela recebe é o de agora, e a tela mostra o que foi: a soma acompanha as vendas.
      const depois = await naTela(casa);
      expect([depois.soma!.venda.centavos, depois.mandado!.faltaMandar, depois.partes.find((x) => x.id === 'vendas')!.situacao]).toEqual([10_000, [], 'mandada']);
      expect((await q(`select parte from pacote_parte where tenant_id = $1 and linhas is not null order by parte`, [casa.t])).map((x) => x.parte)).toEqual(['areceber', 'bebida', 'equipe', 'estoque', 'jornada', 'vendas']);
      expect((await q('select nome from pacote_arquivo where tenant_id = $1', [casa.t])).map((x) => x.nome)).toContain('vendas-de-dezembro.xlsx');
      expect((await links(casa, paulo)).length).toBe(1);
      expect((await q(`select detalhe from pacote_evento where tenant_id = $1 and acao = 'outro_link'`, [casa.t])).map((x) => x.detalhe)).toEqual([{ partes: 4, novas: 4, valeDias: 7 }]);
    });

    it('quem passou a cuidar de mais coisa recebe o resto com o PIN; o que outra pessoa já tem não é lido de novo', async () => {
      const { casa, pessoas: [rita] } = await pequena([['Rita Moraes', 'fiscal'], ['Paulo Siqueira', 'folha']]);
      await q(`update pacote_pessoa set cuida = 'tudo', versao = versao + 1 where id = $1`, [rita.id]);
      const { outro: naLista } = (await naTela(casa)).mandado!.pessoas.find((x) => x.id === rita.id)!;
      expect([naLista!.pedePin, naLista!.partes.includes('equipe')]).toEqual([true, true]);
      const [guardado, ler] = [await q('select parte, lida_em from pacote_parte where tenant_id = $1 order by parte', [casa.t]), jest.spyOn(p.fontes, 'ler')];
      await outro(casa, await toque(casa, rita, { pin: PIN }));
      expect(ler).not.toHaveBeenCalled();
      ler.mockRestore();
      expect(await q('select parte, lida_em from pacote_parte where tenant_id = $1 order by parte', [casa.t])).toEqual(guardado);
      expect((await naTela(casa)).mandado!.pessoas.find((x) => x.id === rita.id)!.outro!.pedePin).toBe(false);
    });

    it('o que impede: o mês que não foi, quem não está na lista, o contato sem conferir, a tela velha, o quinto link do dia', async () => {
      const semMandar = await pequena([['Rita Moraes', 'tudo']], false);
      await expect(outro(semMandar.casa, { chave: randomUUID(), pessoaId: semMandar.pessoas[0].id, partes: ['vendas'] })).rejects.toMatchObject(codigo('AINDA_NAO_FOI'));

      const { casa, pessoas: [rita] } = await pequena([['Rita Moraes', 'fiscal']]);
      const corpo = await toque(casa, rita);
      await expect(outro(casa, { ...corpo, pessoaId: semMandar.pessoas[0].id })).rejects.toMatchObject(codigo('PESSOA_NAO_ENCONTRADA'));
      const velha = await outro(casa, { ...corpo, partes: ['vendas'] }).then(() => null, (e: any) => e.response);
      expect([velha.code, velha.details.agora.mandado.pessoas[0].id]).toEqual(['MUDOU', rita.id]);
      await q('update pacote_pessoa set confirmado_em = null where id = $1', [rita.id]);
      await expect(outro(casa, corpo)).rejects.toMatchObject(codigo('CONTATO_NAO_CONFERIDO'));
      await q('update pacote_pessoa set confirmado_em = now() where id = $1', [rita.id]);
      const marina = await casa.pessoa('Marina', 'gerente', true);
      await expect(outro(casa, corpo, marina)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      for (const torto of [{ ...corpo, partes: [] }, { ...corpo, partes: ['tudo'] }, { ...corpo, partes: 'vendas' }, { ...corpo, pessoaId: 'rita' }, { ...corpo, validade: 15 }]) await expect(outro(casa, torto)).rejects.toBeInstanceOf(BadRequestException);
      expect([(await links(casa, rita)).length, correio.emails]).toEqual([1, []]);

      for (let i = 0; i < 4; i++) await outro(casa, { ...corpo, chave: randomUUID() });
      await expect(outro(casa, { ...corpo, chave: randomUUID() })).rejects.toMatchObject(codigo('MUITOS_LINKS'));
      await q(`update pacote_envio set criado_em = $2 where pessoa_id = $1`, [rita.id, as('2027-01-03')]);
      await outro(casa, { ...corpo, chave: randomUUID() });
      expect((await links(casa, rita)).filter((x) => !x.parado).length).toBe(1);
    });

    it('dois toques juntos mandam um link; se o que ela cuida mudou no meio, nada sai', async () => {
      const { casa, pessoas: [rita] } = await pequena([['Rita Moraes', 'fiscal']]);
      const corpo = await toque(casa, rita);
      const L = await p.cruzar(naVez(casa), [() => outro(casa, corpo), () => outro(casa, corpo)]);
      expect([L.map((r) => r.status), (await links(casa, rita)).length, correio.emails.length]).toEqual([['fulfilled', 'fulfilled'], 2, 1]);
      const trocou = async (c: any) => {
        await naVez(casa)(c);
        await c.query(`update pacote_pessoa set cuida = 'folha', versao = versao + 1 where id = $1`, [rita.id]);
      };
      expect(recusou((await p.cruzar(trocou, [() => outro(casa, { ...corpo, chave: randomUUID() })]))[0])).toBe('MUDOU');
      expect((await links(casa, rita)).length).toBe(2);
    });
  });

  describe('cobrar o recibo', () => {
    const cobrar = (casa: CasaDoPacote, corpo: unknown, u: AuthUser = casa.paulo) => envio.cobrar(u, DEZEMBRO, corpo);
    const toque = (pessoa: Pessoa, x: Record<string, unknown> = {}) => ({ chave: randomUUID(), pessoaId: pessoa.id, texto: 'Olá, Rita. Consegue olhar hoje?', ...x });

    it('vai por e-mail com o texto de quem mandou, uma vez por dia, sem PIN', async () => {
      const { casa, pessoas: [rita] } = await pequena([['Rita Moraes', 'fiscal']]);
      const corpo = toque(rita, { texto: '  Olá, Rita. <b>Consegue</b> olhar hoje?\n' });
      const r = await cobrar(casa, corpo);
      expect(r).toEqual({ mes: DEZEMBRO, frase: 'Cobrança mandada a Rita.', recado: null });
      const email = correio.doEmail(rita.email);
      expect([email.assunto, email.texto.split('\n\n').slice(0, 2)]).toEqual(['Falta o seu "Recebi" de dezembro: Rede de Teste', ['Olá, Rita. <b>Consegue</b> olhar hoje?', 'A página vale até segunda, 11/01.']]);
      expect(email.html).toContain('&lt;b&gt;Consegue&lt;/b&gt;');
      expect((await naTela(casa)).mandado!.pessoas[0].cobrar).toMatchObject({ pode: false, porque: 'A cobrança de hoje já foi.' });

      expect(await cobrar(casa, corpo)).toEqual(r);
      await expect(cobrar(casa, { ...corpo, texto: 'Outra coisa' })).rejects.toMatchObject(codigo('CHAVE_USADA'));
      await expect(cobrar(casa, toque(rita))).rejects.toMatchObject(codigo('JA_COBROU_HOJE'));
      expect([correio.emails.length, p.auditou(casa.t, 'pacote_contador_cobranca').map((a) => a.detalhe)]).toEqual([1, [{ mes: DEZEMBRO }]]);
      // No dia seguinte, dá de novo.
      await q(`update pacote_recado set criado_em = $2 where tenant_id = $1 and tipo = 'cobranca'`, [casa.t, as('2027-01-03')]);
      await cobrar(casa, toque(rita));
      expect(correio.emails.length).toBe(2);
    });

    it('com o link vencido, o e-mail diz como pedir outro; o que não saiu é dito e não conta como cobrança', async () => {
      const { casa, pessoas: [rita] } = await pequena([['Rita Moraes', 'fiscal']]);
      await q(`update pacote_envio set vence_em = clock_timestamp() - interval '1 second' where tenant_id = $1`, [casa.t]);
      correio.proximos.email.push(500);
      const corpo = toque(rita);
      const r = await cobrar(casa, corpo);
      expect([r.frase, r.recado]).toEqual(['Rita: o e-mail ainda não saiu. O Regem tenta de novo sozinho.', expect.stringMatching(/^O e-mail ainda não saiu/)]);
      await q(`update pacote_recado set situacao = 'desistiu', erro = 'recusado', fechado_em = now() where tenant_id = $1 and tipo = 'cobranca'`, [casa.t]);
      expect((await naTela(casa)).mandado!.pessoas[0].cobrar!.pode).toBe(true);
      await cobrar(casa, toque(rita));
      expect(correio.doEmail(rita.email).texto).toContain('O link venceu. Abra a página e toque em "Pedir outro link".');
    });

    it('o que impede: já confirmou, o link parou, o contato mudou, o mês não foi a ela, a mensagem vazia', async () => {
      const { casa, pessoas: [rita, paulo], mesId } = await pequena([['Rita Moraes', 'fiscal'], ['Paulo Siqueira', 'folha']]);
      await confirmou(casa, mesId, rita);
      await expect(cobrar(casa, toque(rita))).rejects.toMatchObject(codigo('NADA_A_COBRAR'));
      expect((await naTela(casa)).mandado!.pessoas.find((x) => x.id === rita.id)!.cobrar).toBeNull();
      await q(`update pacote_envio set parado_em = now(), parado_porque = 'erros' where pessoa_id = $1`, [paulo.id]);
      await expect(cobrar(casa, toque(paulo))).rejects.toMatchObject(codigo('LINK_PARADO'));
      await q('update pacote_pessoa set confirmado_em = null where id = $1', [paulo.id]);
      await expect(cobrar(casa, toque(paulo))).rejects.toMatchObject(codigo('CONTATO_NAO_CONFERIDO'));
      const ivo = await casa.recebe('Ivo Braga', 'tudo');
      await expect(cobrar(casa, toque(ivo))).rejects.toMatchObject(codigo('PESSOA_NAO_ENCONTRADA'));
      await expect(cobrar(casa, toque(rita, { texto: ' \n ' }))).rejects.toMatchObject(codigo('SEM_TEXTO'));
      await expect(cobrar(casa, toque(rita, { texto: 'x'.repeat(601) }))).rejects.toBeInstanceOf(BadRequestException);
      await expect(cobrar(casa, toque(rita), await casa.pessoa('Marina', 'gerente', true))).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      expect([correio.emails, (await um('select count(*)::int as n from pacote_recado where tenant_id = $1 and tipo = $2', casa.t, 'cobranca')).n]).toEqual([[], 0]);
    });
  });

  describe('pedir à gerência', () => {
    let casa: CasaDoPacote;
    let marina: AuthUser;
    const pedir = (chave: string = randomUUID(), u: AuthUser = casa.paulo) => loja.pedir(u, DEZEMBRO, { chave });
    const doGerente = async (qual: string): Promise<MesDoGerente> => (await mes.ver(marina, qual, {})) as MesDoGerente;

    beforeAll(async () => {
      casa = await p.novaEmpresa();
      await p.semearDezembro(casa);
      await casa.recebe('Rita Moraes', 'tudo');
      marina = await casa.pessoa('Marina', 'gerente', false);
    });

    it('a tela diz a quem pedir, o que falta naquela loja e o que fica com o presidente', async () => {
      const { pedir: x } = await naTela(casa);
      expect(x!.para.map((l) => [l.loja, l.gerentes.map((g) => g.nome), l.pedidoEm])).toEqual([['Loja Centro', ['Marina'], null]]);
      expect(x!.para[0].itens).toEqual(expect.arrayContaining(['Helena: sem a saída em 03/12', expect.stringMatching(/^Loja Centro: 1 item com saldo ficou sem contar/)]));
      expect(x!.para[0].itens.join()).not.toMatch(/Igor|Loja Norte|extrato/);
      expect(x!.comVoce).toBe('Com você: notas de compra, vendas do mês e extrato do banco. Sem gerente no Regem: Loja Norte.');
    });

    it('fica registrado: a gerente vê o pedido na tela dela, e o banco não guarda nome de ninguém', async () => {
      const chave = randomUUID();
      const r = await pedir(chave);
      expect(r).toEqual({ mes: DEZEMBRO, frase: 'Pedido registrado. Marina vê o que falta na tela do pacote. Quem ligou o WhatsApp ao Mister recebe também lá, se o aviso estiver ligado.', para: [{ lojaId: casa.centro, loja: 'Loja Centro', gerentes: ['Marina'], quantas: expect.any(Number) }] });
      expect((await naTela(casa)).pedir!.para[0].pedidoEm).toMatch(/^2027-01-04T12:/);
      const [centro, norte] = [await doGerente(casa.centro), await doGerente(casa.norte)];
      expect([centro.faixas[0].texto, norte.faixas[0].texto]).toEqual(['O presidente pediu em segunda, 04/01.', null]);
      const [guardado, ...resto] = await q('select itens, para_id::text as para, unidade_id::text as loja, pedido_por_nome as por from pacote_pedido where tenant_id = $1', [casa.t]);
      expect([resto, guardado.para, guardado.loja, guardado.por, guardado.itens.length]).toEqual([[], marina.colaboradorId, casa.centro, 'Paulo', r.para[0].quantas]);
      for (const i of guardado.itens) expect(i).toEqual({ parte: expect.stringMatching(/^(ponto|estoque|equipe|jornada)$/), chave: expect.any(String) });
      expect(JSON.stringify(guardado.itens)).not.toMatch(/Helena|saída/);

      expect(await pedir(chave)).toEqual(r);
      expect([(await um('select count(*)::int as n from pacote_pedido where tenant_id = $1', casa.t)).n, p.auditou(casa.t, 'pacote_contador_pedido').map((a) => a.detalhe)]).toEqual([1, [{ mes: DEZEMBRO }]]);
      expect([correio.emails, correio.whatsapps]).toEqual([[], []]);
    });

    it('resolvido o que foi pedido, a frase sai da tela da gerente e a do presidente volta ao começo', async () => {
      await q(`update pacote_pedido set itens = '[{"parte":"ponto","chave":"ponto|ja-resolvido"}]' where tenant_id = $1`, [casa.t]);
      expect([(await doGerente(casa.centro)).faixas[0].texto, (await naTela(casa)).pedir!.para[0].pedidoEm]).toEqual([null, null]);
    });

    it('com duas pessoas na gerência da loja, o pedido vai às duas', async () => {
      const carlos = await casa.pessoa('Carlos', 'gerente', false);
      const r = await pedir();
      expect([r.frase, r.para[0].gerentes]).toEqual(['Pedido registrado. Carlos e Marina veem o que falta na tela do pacote. Quem ligou o WhatsApp ao Mister recebe também lá, se o aviso estiver ligado.', ['Carlos', 'Marina']]);
      await q(`update colaborador set status = 'desligado' where id = $1`, [carlos.colaboradorId]);
      expect((await naTela(casa)).pedir!.para[0].gerentes.map((g) => g.nome)).toEqual(['Marina']);
    });

    it('desligado nos ajustes, sem nada faltando ou sem gerente, não há o que pedir', async () => {
      await q('insert into pacote_ajuste (tenant_id, pedir_gerencia) values ($1, false)', [casa.t]);
      expect((await naTela(casa)).pedir).toBeNull();
      await expect(pedir()).rejects.toMatchObject(codigo('PEDIDO_DESLIGADO'));
      await q('delete from pacote_ajuste where tenant_id = $1', [casa.t]);
      await expect(pedir(randomUUID(), marina)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(loja.pedir(casa.paulo, DEZEMBRO, {})).rejects.toBeInstanceOf(BadRequestException);
      await expect(loja.pedir(casa.paulo, '2026-10', { chave: randomUUID() })).rejects.toMatchObject(codigo('MES_NAO_ENCONTRADO'));

      // Falta a contagem nas duas lojas, e nenhuma tem gerente.
      const outra = await pequena([['Rita Moraes', 'tudo']], false);
      expect((await naTela(outra.casa)).pedir).toBeNull();
      const semGerente = await pedir(randomUUID(), outra.casa.paulo).then(() => null, (e: any) => e.response);
      expect([semGerente.code, semGerente.message]).toEqual(['NADA_A_PEDIR', 'A loja em que falta alguma coisa está sem gerente no Regem.']);
      // Em novembro não há contagem: com gerente, e sem nada faltando.
      await outra.casa.pessoa('Marina', 'gerente', false);
      await outra.casa.por('pacote_mes', { mes: '2026-11' });
      const semFalta = await loja.pedir(outra.casa.paulo, '2026-11', { chave: randomUUID() }).then(() => null, (e: any) => e.response);
      expect([semFalta.code, semFalta.message]).toEqual(['NADA_A_PEDIR', 'Nada do que é da gerência está faltando.']);
      await mandarOMes(outra.casa);
      await expect(pedir(randomUUID(), outra.casa.paulo)).rejects.toMatchObject(codigo('JA_MANDADO'));
      expect([(await naTela(outra.casa)).pedir, (await um('select count(*)::int as n from pacote_pedido where tenant_id = $1', outra.casa.t)).n]).toEqual([null, 0]);
    });
  });

  describe('responder o escritório', () => {
    let casa: CasaDoPacote;
    let rita: Pessoa;
    let mesId: string;
    let pergunta: string;
    const responder = (corpo: unknown, id = pergunta, u: AuthUser = casa.paulo) => loja.responder(u, DEZEMBRO, id, corpo);

    beforeAll(async () => {
      ({ casa, pessoas: [rita], mesId } = await pequena([['Rita Moraes', 'fiscal']]));
      const [{ id: doEnvio }] = await links(casa, rita);
      pergunta = await casa.por('pacote_pergunta', { mes_id: mesId, pessoa_id: rita.id, envio_id: doEnvio, chave: randomUUID(), texto: 'Falta a nota 1.204?' });
    });

    it('a resposta fica na pergunta, e a frase diz até quando dá para ler', async () => {
      expect((await naTela(casa)).perguntas).toEqual([{ id: pergunta, pessoaId: rita.id, nome: 'Rita Moraes', texto: 'Falta a nota 1.204?', em: expect.any(String), resposta: null, respondidaEm: null, respondidaPor: null, versao: 0 }]);
      const r = await responder({ versao: 0, texto: ' Está na relação,\n na folha 2. ' });
      expect(r).toEqual({
        frase: 'Respondido. Rita lê na página, até segunda, 11/01.',
        pergunta: expect.objectContaining({ id: pergunta, resposta: 'Está na relação, na folha 2.', respondidaPor: 'Paulo', respondidaEm: expect.stringMatching(/^2027-01-04T12:/), versao: 1 }),
      });
      expect((await naTela(casa)).perguntas).toEqual([r.pergunta]);
      expect(await responder({ versao: 0, texto: 'Está na relação, na folha 2.' })).toEqual(r);
      expect([p.auditou(casa.t, 'pacote_contador_pergunta').length, correio.emails]).toEqual([1, []]);
    });

    it('com a versão velha, a tela recebe a resposta que está lá; com a de agora, dá para escrever de novo', async () => {
      const recusa = await responder({ versao: 0, texto: 'Outra coisa' }).then(() => null, (e: any) => e.response);
      expect([recusa.code, recusa.details.agora.resposta]).toEqual(['MUDOU', 'Está na relação, na folha 2.']);
      expect((await responder({ versao: 1, texto: 'Está na folha 3.' })).pergunta).toMatchObject({ resposta: 'Está na folha 3.', versao: 2 });
    });

    it('quando a pessoa não abre mais a página, a frase diz o que fazer', async () => {
      await q(`update pacote_envio set vence_em = clock_timestamp() - interval '1 second' where tenant_id = $1`, [casa.t]);
      expect((await responder({ versao: 2, texto: 'Está na folha 4.' })).frase).toBe('Respondido. O link de Rita não abre mais: mande outro para a resposta chegar.');
      await p.pessoas.remover(casa.paulo, rita.id, { versao: 0 });
      expect((await responder({ versao: 3, texto: 'Está na folha 5.' })).frase).toBe('Respondido. Quem perguntou saiu da lista e não abre mais a página.');
    });

    it('só o presidente, só a pergunta deste mês e desta empresa, e nunca em branco', async () => {
      const vizinha = await pequena([['Ivo Braga', 'tudo']]);
      await expect(responder({ versao: 4, texto: 'Oi' }, pergunta, vizinha.casa.paulo)).rejects.toMatchObject(codigo('PERGUNTA_NAO_ENCONTRADA'));
      for (const id of [randomUUID(), 'x', '']) await expect(responder({ versao: 4, texto: 'Oi' }, id)).rejects.toMatchObject(codigo('PERGUNTA_NAO_ENCONTRADA'));
      await expect(responder({ versao: 4, texto: '  ' })).rejects.toMatchObject(codigo('SEM_TEXTO'));
      for (const torto of [{ versao: 4 }, { versao: 4, texto: 'x'.repeat(1001) }, { versao: '4', texto: 'Oi' }, { versao: 4, texto: 'Oi', para: 'todos' }]) await expect(responder(torto)).rejects.toBeInstanceOf(BadRequestException);
      await expect(responder({ versao: 4, texto: 'Oi' }, pergunta, await casa.pessoa('Marina', 'gerente', true))).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      expect((await um('select versao from pacote_pergunta where id = $1', pergunta)).versao).toBe(4);
    });
  });

  it('nada disto leva contato, endereço, PIN nem o que foi escrito para a trilha, a auditoria e o log', async () => {
    const trilha = await q('select acao, detalhe from pacote_evento', []);
    expect(new Set(trilha.map((x) => x.acao))).toEqual(new Set(['mandado', 'outro_link', 'cobrada', 'pedido', 'respondida', 'pessoa_saiu']));
    expect(semSorteio([p.auditados, trilha, logs])).not.toMatch(new RegExp(`contabilhorizonte|${PIN}|${PIN_ERRADO}|/k/|folha 2|Consegue`));
  });

  it('desligado, nenhuma destas portas lê o banco', async () => {
    const { casa, pessoas: [rita] } = await pequena([['Rita Moraes', 'tudo']]);
    delete process.env.PACOTE_DO_CONTADOR;
    const [lido, transacao] = [jest.spyOn(p.db, 'execute'), jest.spyOn(p.db, 'transaction')];
    const [chave, pessoaId] = [randomUUID(), rita.id];
    try {
      for (const porta of [
        () => envio.outroLink(casa.paulo, DEZEMBRO, { chave, pessoaId, partes: ['vendas'] }), () => envio.cobrar(casa.paulo, DEZEMBRO, { chave, pessoaId, texto: 'Oi' }),
        () => loja.pedir(casa.paulo, DEZEMBRO, { chave }), () => loja.responder(casa.paulo, DEZEMBRO, chave, { versao: 0, texto: 'Oi' }),
      ]) await expect(porta()).rejects.toMatchObject(codigo('PACOTE_INDISPONIVEL'));
      expect([lido.mock.calls.length, transacao.mock.calls.length]).toEqual([0, 0]);
    } finally {
      process.env.PACOTE_DO_CONTADOR = '1';
      lido.mockRestore();
      transacao.mockRestore();
    }
  });
});
