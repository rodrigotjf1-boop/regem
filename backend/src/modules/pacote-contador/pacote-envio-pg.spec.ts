import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { decifrarBytes } from '../../common/cifra-segredo';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigo, PIN, PIN_ERRADO, recusou, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { as, DEZEMBRO, montarPacote, SEGREDOS, type CasaDoPacote } from './pacote-banco.teste-spec';
import type { EmailRecebido } from './pacote-correio.teste-spec';
import type { MesDoGerente, MesDoPresidente } from './pacote-mes.service';
import { resumoDe } from './pacote.link';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O envio do mês contra o Postgres, com as leituras e os serviços de verdade; só o Resend e o WhatsApp são de mentira. O dezembro inteiro vai uma vez, e o
// que se vê depois dele (a tela, a gaveta, o gerente) é lido do que ficou gravado.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(240_000);

const DO_FISCAL = ['emitidas', 'compra', 'vendas', 'bebida', 'estoque', 'areceber', 'extrato'];
const DA_FOLHA = ['ponto', 'equipe', 'jornada'];

comBanco('o envio do mês (Postgres)', () => {
  const p = montarPacote('pacote_envio');
  const { q, mes, envio, correio } = p;
  const logs: string[] = [];

  const naTela = async (casa: CasaDoPacote, u: AuthUser = casa.paulo): Promise<MesDoPresidente> => (await mes.ver(u, null, {})) as MesDoPresidente;
  /** O que a tela manda no toque: a versão que ela mostrou, uma chave e o PIN. */
  const toque = async (casa: CasaDoPacote, x: Record<string, unknown> = {}) => {
    const { envio: previsto } = await naTela(casa);
    return { chave: randomUUID(), versao: previsto!.versao, pin: PIN, ...(previsto!.digite ? { confirmacao: previsto!.digite } : {}), ...x };
  };
  const mandar = (casa: CasaDoPacote, corpo: unknown, u: AuthUser = casa.paulo) => envio.mandar(u, DEZEMBRO, corpo);
  const naVez = (casa: CasaDoPacote) => (c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pacote:${casa.t}`]);
  const um = async (texto: string, ...params: unknown[]): Promise<any> => (await q(texto, params))[0];
  const errosDoPin = async (casa: CasaDoPacote): Promise<number> => (await um('select coalesce(sum(erros), 0)::int as n from pacote_pin where tenant_id = $1', casa.t)).n;
  const nadaSaiu = async (casa: CasaDoPacote): Promise<void> => {
    const n = await um(
      `select (select count(*)::int from pacote_envio where tenant_id = $1) as envios, (select count(*)::int from pacote_arquivo where tenant_id = $1) as arquivos,
              (select count(*)::int from pacote_mes where tenant_id = $1 and mandado_em is not null and mes = $2) as mandados`, casa.t, DEZEMBRO);
    expect([n, correio.emails.length, correio.whatsapps.length, p.auditou(casa.t, 'pacote_contador_envio')]).toEqual([{ envios: 0, arquivos: 0, mandados: 0 }, 0, 0, []]);
  };
  /** Uma empresa pequena, com alguém para receber e uma venda. */
  const pequena = async (...quem: [string, 'fiscal' | 'folha' | 'tudo'][]) => {
    const casa = await p.novaEmpresa();
    const pessoas: Awaited<ReturnType<CasaDoPacote['recebe']>>[] = [];
    for (const [nome, cuida] of quem) pessoas.push(await casa.recebe(nome, cuida));
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    return { casa, pessoas };
  };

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

  describe('o dezembro inteiro', () => {
    let casa: CasaDoPacote;
    let marina: AuthUser;
    let rita: { id: string; email: string; whatsapp: string };
    let paulo: { id: string; email: string; whatsapp: string };
    let antes: MesDoPresidente;
    let foi: Awaited<ReturnType<typeof toque>>;
    let resposta: Awaited<ReturnType<typeof mandar>>;
    let emails: EmailRecebido[];

    beforeAll(async () => {
      casa = await p.novaEmpresa();
      await p.semearDezembro(casa);
      marina = await casa.pessoa('Marina', 'gerente', false, { ver_valores: true });
      rita = await casa.recebe('Rita Moraes', 'fiscal');
      paulo = await casa.recebe('Paulo Siqueira', 'folha');
    });

    it('o primeiro da empresa pede "enviar" e o número certo; sem isso ou com o PIN errado, nada sai', async () => {
      const certo = await toque(casa);
      expect(certo.confirmacao).toBe('enviar 10');
      for (const confirmacao of [undefined, 'enviar', 'mandar 10', '10']) await expect(mandar(casa, { ...certo, confirmacao })).rejects.toMatchObject(codigo('CONFIRMACAO_INVALIDA'));
      await expect(mandar(casa, { ...certo, confirmacao: 'enviar 11' })).rejects.toMatchObject(codigo('NUMERO_DIFERENTE', { total: 10 }));
      expect(await errosDoPin(casa)).toBe(0);
      await expect(mandar(casa, { ...certo, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO', { restam: 4 }));
      await expect(mandar(casa, { ...certo, pin: '12' })).rejects.toMatchObject(codigo('PIN_FORMATO'));
      expect(await errosDoPin(casa)).toBe(1);
      await nadaSaiu(casa);
    });

    it('campo a mais, versão torta ou sem a chave: o pedido é recusado inteiro', async () => {
      const certo = await toque(casa);
      for (const torto of [{ ...certo, quem: rita.id }, { ...certo, versao: 'x' }, { ...certo, chave: '1' }, { versao: certo.versao, pin: PIN }, null, []]) await expect(mandar(casa, torto)).rejects.toBeInstanceOf(BadRequestException);
      await nadaSaiu(casa);
    });

    it('mudou uma venda depois que a tela abriu: ela recebe o mês de agora, e o PIN não se gasta', async () => {
      const velho = await toque(casa);
      const venda = await casa.noBalcao(casa.norte, '2026-12-30', '12:00', 5, 'dinheiro');
      const recusa = await mandar(casa, velho).then(() => null, (e: any) => e.response);
      expect([recusa.code, recusa.details.agora.soma.venda.centavos, recusa.details.agora.envio.versao === velho.versao]).toEqual(['MUDOU', 36_900, false]);
      await q('delete from comanda where id = $1', [venda]);
      expect(await errosDoPin(casa)).toBe(1);
      await nadaSaiu(casa);
    });

    it('com tudo certo, vai um link para cada um, só com as partes dele', async () => {
      antes = await naTela(casa);
      foi = await toque(casa);
      resposta = await mandar(casa, foi);
      emails = [...correio.emails];
      expect(correio.whatsapps).toEqual([]);
      expect(resposta).toEqual({
        mes: DEZEMBRO, frase: 'Mandado. Esta tela mostra quando cada um confirmar.', links: [{ pessoaId: rita.id, nome: 'Rita Moraes', recado: null }, { pessoaId: paulo.id, nome: 'Paulo Siqueira', recado: null }],
      });
      const envios = await q(`select pessoa_id::text as pessoa, tipo, nome, cuida, partes, link_hash as link, to_char(vale_ate, 'YYYY-MM-DD') as ate, vence_em > now() as vale, aberturas, chave::text as chave,
                                     mandado_por_nome as por from pacote_envio where tenant_id = $1 order by criado_em`, [casa.t]);
      expect(envios).toEqual([
        { pessoa: rita.id, tipo: 'mes', nome: 'Rita Moraes', cuida: 'fiscal', partes: DO_FISCAL, link: resumoDe(correio.enderecoPara(rita.email)), ate: '2027-01-11', vale: true, aberturas: 0, chave: foi.chave, por: 'Paulo' },
        { pessoa: paulo.id, tipo: 'mes', nome: 'Paulo Siqueira', cuida: 'folha', partes: DA_FOLHA, link: resumoDe(correio.enderecoPara(paulo.email)), ate: '2027-01-11', vale: true, aberturas: 0, chave: foi.chave, por: 'Paulo' },
      ]);
      expect(await um('select mandado_por_nome as por, chave::text as chave, versao, faltas, montado_em is not null as montado from pacote_mes where tenant_id = $1', casa.t))
        .toEqual({ por: 'Paulo', chave: foi.chave, versao: 1, faltas: antes.envio!.falta ? expect.any(Number) : 0, montado: true });
    });

    it('cada e-mail diz só as partes de quem o recebe; o da folha, que a gorjeta ainda não vai; e nenhum leva o código que abre a página', () => {
      expect(emails.map((e) => [e.para, e.assunto]).sort()).toEqual([[paulo.email, 'Pacote de dezembro de Rede de Teste'], [rita.email, 'Pacote de dezembro de Rede de Teste']].sort());
      const [daRita, doPaulo] = [rita, paulo].map((x) => emails.find((e) => e.para === x.email)!.texto);
      expect(daRita).toContain('O pacote de dezembro de 2026 está na sua página: notas emitidas, notas de compra, vendas do mês, bebida de revenda, contagem de 31/12, vendido e não recebido e extrato do banco.');
      expect(doPaulo).toContain('O pacote de dezembro de 2026 está na sua página: ponto do mês, mudanças da equipe e jornada nova.');
      expect([daRita.includes('Ainda não vai pelo Regem'), doPaulo.includes('Ainda não vai pelo Regem: gorjeta.')]).toEqual([false, true]);
      for (const [texto, final] of [[daRita, rita.whatsapp.slice(-2)], [doPaulo, paulo.whatsapp.slice(-2)]]) {
        expect(texto).toContain(`a página pede um código, que vai ao seu WhatsApp, de final ${final}. Ela vale até segunda, 11/01 e abre até 10 vezes.`);
        expect(texto).not.toMatch(/\b\d{6}\b|R\$|Helena|Igor/);
      }
    });

    it('o retrato guarda as 11 partes, e o que se compara só das que alguém recebe; nada em aberto no banco', async () => {
      const partes = await q('select parte, ligada, linhas is not null as compara, conteudo, linhas from pacote_parte where tenant_id = $1', [casa.t]);
      expect(partes.length).toBe(11);
      expect(partes.filter((x) => x.compara).map((x) => x.parte).sort()).toEqual([...DO_FISCAL, ...DA_FOLHA].sort());
      expect(partes.filter((x) => !x.ligada).map((x) => x.parte)).toEqual(['gorjeta']);
      // Cifrado do começo ao fim: um nome em aberto traria aspas e espaço. Procurar "Igor" ali dentro reprova por sorte.
      for (const x of partes) expect([x.conteudo, x.linhas ?? 'v1:AA=='].every((v) => /^v1:[A-Za-z0-9+/=:]+$/.test(v))).toBe(true);
    });

    it('os 15 arquivos: 3 se refazem na hora, os outros ficam cifrados e voltam iguais, e os da equipe vão marcados', async () => {
      const L = await q('select parte, tipo, nome, unidade_id::text as loja, pessoal, refeito, conteudo, bytes, sha256 from pacote_arquivo where tenant_id = $1 order by ordem', [casa.t]);
      expect(L.map((a) => a.nome).sort()).toEqual([
        'a-receber-em-31-12.xlsx', 'bebida-de-revenda.xlsx', 'contagem-31-12.xlsx', 'cupons-do-atacarejo.pdf', 'extrato-centro.ofx', 'extrato-norte.ofx', 'horas-e-faltas.xlsx', 'jornada-nova.xlsx',
        'mudancas-da-equipe.xlsx', 'notas-de-compra.zip', 'notas-emitidas-centro.zip', 'ponto-centro.pdf', 'ponto-norte.pdf', 'relacao-das-notas.xlsx', 'vendas-de-dezembro.xlsx',
      ]);
      expect(L.filter((a) => a.refeito).map((a) => [a.tipo, a.conteudo, a.sha256]).sort()).toEqual([['cupons', null, null], ['xml_compra', null, null], ['xml_emitidas', null, null]]);
      expect(L.filter((a) => a.pessoal).map((a) => a.parte).sort()).toEqual(['equipe', 'jornada', 'ponto', 'ponto', 'ponto']);
      expect(L.find((a) => a.nome === 'ponto-norte.pdf')!.loja).toBe(casa.norte);
      for (const a of L.filter((x) => !x.refeito)) {
        const guardado = a.conteudo.toString('utf8');
        const bytes = decifrarBytes(guardado);
        expect([a.nome, guardado.startsWith('v1:'), bytes.length, createHash('sha256').update(bytes).digest('hex')]).toEqual([a.nome, true, a.bytes, a.sha256]);
        expect([a.nome, bytes.subarray(0, 4).toString('latin1')]).toEqual([a.nome, a.nome.endsWith('.xlsx') ? 'PK\u0003\u0004' : a.nome.endsWith('.pdf') ? '%PDF' : 'OFXH']);
      }
    });

    it('o mesmo toque de novo responde o que o primeiro fez; outro toque ouve que o mês já foi', async () => {
      expect(await mandar(casa, foi)).toEqual(resposta);
      // Nem confere o PIN outra vez: a resposta é a do que já aconteceu.
      expect(await mandar(casa, { ...foi, pin: PIN_ERRADO, confirmacao: undefined })).toEqual(resposta);
      const outro = await mandar(casa, { ...foi, chave: randomUUID() }).then(() => null, (e: any) => e.response);
      expect([outro.code, outro.message, outro.details]).toEqual(['JA_MANDADO', expect.stringMatching(/^Dezembro já foi mandado em segunda, 04\/01, às 09:\d\d, por Paulo\.$/), { em: expect.stringMatching(/^2027-01-04T12:/), por: 'Paulo' }]);
      expect([correio.emails.length, (await um('select count(*)::int as n from pacote_envio where tenant_id = $1', casa.t)).n]).toEqual([0, 2]);
    });

    it('a trilha do mês diz quem mandou e a quem; a auditoria da empresa, só que o mês foi', async () => {
      expect(p.auditou(casa.t, 'pacote_contador_envio').map((a) => [a.atorId, a.detalhe, a.entidadeTipo])).toEqual([[casa.paulo.colaboradorId, { mes: DEZEMBRO }, 'pacote_envio']]);
      const trilha = await q('select acao, detalhe, por_nome as por from pacote_evento where tenant_id = $1 order by ordem', [casa.t]);
      expect(trilha).toEqual([{ acao: 'mandado', por: 'Paulo', detalhe: { partes: 10, pessoas: ['Rita Moraes', 'Paulo Siqueira'], faltas: expect.any(Number), valeDias: 7 } }]);
      expect(semSorteio([p.auditados, trilha, logs])).not.toMatch(new RegExp(`contabilhorizonte|${PIN}|${PIN_ERRADO}|/k/`));
    });

    it('na tela, o mês mandado: quando foi, a quem, o que cada um recebeu e o link dele', async () => {
      const m = await naTela(casa);
      expect([m.situacao, m.envio, m.primeiraVez, m.correcao, m.mudou, m.perguntas, m.avisos, m.soma]).toEqual(['mandado', null, null, null, [], [], [], antes.soma]);
      expect(m.faixas).toEqual([{ tom: 'info', titulo: expect.stringMatching(/^Mandado em segunda, 04\/01, às 09:\d\d$/), texto: 'Rita ainda não abriu. Paulo ainda não abriu.', lista: [] }]);
      expect(m.partes.map((x) => [x.id, x.situacao, x.porque, x.para.map((y) => y.nome)])).toEqual(expect.arrayContaining([
        ['vendas', 'mandada', null, ['Rita Moraes']], ['ponto', 'mandada', null, ['Paulo Siqueira']], ['gorjeta', 'desligada', null, []],
      ]));
      expect(m.contagens).toMatchObject({ todas: 11, mandada: 10, desligada: 1, falta: 0, pronta: 0 });
      expect([m.mandado!.por, m.mandado!.vistoEm, m.mandado!.faltaMandar]).toEqual(['Paulo', null, []]);
      expect(m.mandado!.pessoas[0]).toEqual({
        id: rita.id, nome: 'Rita Moraes', cuida: 'fiscal', naLista: true, abriu: null, confirmouEm: null, espera: 'mes',
        recebeu: 'notas emitidas, notas de compra, vendas do mês, bebida de revenda, contagem de 31/12, vendido e não recebido e extrato do banco',
        link: { situacao: 'vale', valeAte: '2027-01-11', frase: 'Vale até segunda, 11/01', pediuOutroEm: null, recado: null },
        cobrar: { pode: true, porque: null, texto: 'Olá, Rita. O pacote de dezembro está na sua página desde 04/01. Pode conferir e tocar em "Recebi"? Se faltar algo, escreva por lá mesmo.' },
        outro: { pedePin: false, partes: DO_FISCAL, frase: expect.stringMatching(/^notas emitidas, .+ e extrato do banco$/) },
      });
      expect(m.mandado!.pessoas[1]).toMatchObject({ nome: 'Paulo Siqueira', recebeu: 'ponto do mês, mudanças da equipe e jornada nova', outro: { pedePin: false, partes: DA_FOLHA } });
    });

    it('o que se vende ou se corrige depois não muda o que foi: a gaveta e a soma são as do dia do envio', async () => {
      const [vendas, emitidas] = [await mes.parte(casa.paulo, null, DEZEMBRO, 'vendas'), await mes.parte(casa.paulo, null, DEZEMBRO, 'emitidas')];
      await casa.noBalcao(casa.norte, '2026-12-30', '12:00', 500, 'dinheiro');
      expect(await mes.parte(casa.paulo, null, DEZEMBRO, 'vendas')).toEqual(vendas);
      expect((await naTela(casa)).soma).toEqual(antes.soma);
      expect([vendas.situacao, vendas.topo.titulo, vendas.topo.texto, vendas.sub]).toEqual(['mandada', 'Mandada em segunda, 04/01', 'Rita ainda não abriu.', 'Dezembro de 2026 · para Rita, fiscal']);
      expect(vendas.arquivos).toEqual([{ nome: 'vendas-de-dezembro.xlsx', detalhe: expect.any(String) }]);
      // Do que já foi não se corrige nada por aqui; só as vendas sem nota ainda se olham.
      expect([vendas.acao, emitidas.acao !== null]).toEqual([null, true]);
      const gorjeta = await mes.parte(casa.paulo, null, DEZEMBRO, 'gorjeta');
      expect([gorjeta.situacao, gorjeta.topo.texto, gorjeta.arquivos]).toEqual(['desligada', 'A divisão da gorjeta ainda não é feita no Regem.', []]);
    });

    it('as vendas sem nota do mês mandado são as que foram, e a lista de uma a uma está na relação', async () => {
      const s = await mes.semNota(casa.paulo, DEZEMBRO, {});
      expect([s.titulo, s.topo.texto, s.vendas, s.paginas]).toEqual(['6 vendas sem nota', 'Foi no pacote do jeito que está, numa folha à parte.', null, 1]);
      expect(s.grupos.reduce((n, g) => n + g.centavos, 0)).toBe(24_100);
    });

    it('o gerente vê que o pacote foi, sem valor, sem quem recebeu e sem os contatos', async () => {
      const m = (await mes.ver(marina, casa.centro, {})) as MesDoGerente;
      expect([m.quem, m.situacao, m.faixas]).toEqual(['gerente', 'mandado', [{ tom: 'info', titulo: 'O pacote de dezembro já foi', texto: 'Se alguma coisa da sua loja mudar, ela aparece aqui.', lista: [] }]]);
      expect(m.partes.every((x) => x.situacao === 'mandada' && x.para.length === 0)).toBe(true);
      for (const r of [m, ...(await Promise.all(m.partes.map((x) => mes.parte(marina, casa.centro, DEZEMBRO, x.id))))]) {
        const texto = semSorteio(r);
        expect(texto).not.toMatch(/R\$|contabilhorizonte|Rita|Siqueira|"soma"|"envio"|"pin"|"mandado":/);
        expect(texto.match(/"centavos":(?!null)[^,}]+/g)).toBeNull();
      }
    });

    it('nada do que foi leva o motivo de um afastamento, de uma saída ou de um cancelamento', async () => {
      const guardado = await q('select conteudo from pacote_parte where tenant_id = $1', [casa.t]);
      const aberto = guardado.map((x) => decifrarBytes(x.conteudo).toString('utf8')).join('\n');
      for (const segredo of Object.values(SEGREDOS)) expect(aberto).not.toContain(segredo);
    });
  });

  it('dois toques ao mesmo tempo mandam um: o mesmo toque recebe a mesma resposta, o outro ouve que já foi', async () => {
    const { casa } = await pequena(['Rita Moraes', 'fiscal'], ['Paulo Siqueira', 'folha']);
    const corpo = await toque(casa);
    const [a, b, c] = await p.cruzar(naVez(casa), [() => mandar(casa, corpo), () => mandar(casa, corpo), () => mandar(casa, { ...corpo, chave: randomUUID() })]);
    const [foram, naoFoi] = [[a, b, c].filter((r) => r.status === 'fulfilled'), [a, b, c].filter((r) => r.status === 'rejected')];
    expect([naoFoi.length >= 1, naoFoi.every((r) => recusou(r) === 'JA_MANDADO')]).toEqual([true, true]);
    expect(new Set(foram.map((r: any) => JSON.stringify(r.value.links.map((l: any) => l.pessoaId)))).size).toBe(1);
    expect([correio.emails.length, (await um('select count(*)::int as n from pacote_envio where tenant_id = $1', casa.t)).n, p.auditou(casa.t, 'pacote_contador_envio').length]).toEqual([2, 2, 1]);
  });

  it('quem recebe mudou enquanto o envio esperava a vez: nada sai, e a tela recebe o de agora', async () => {
    const { casa, pessoas } = await pequena(['Rita Moraes', 'tudo']);
    const corpo = await toque(casa);
    const trocou = async (c: any) => {
      await naVez(casa)(c);
      await c.query(`update pacote_pessoa set cuida = 'fiscal', versao = versao + 1 where id = $1`, [pessoas[0].id]);
    };
    const [r] = (await p.cruzar(trocou, [() => mandar(casa, corpo)])) as any[];
    expect([recusou(r), r.reason.response.details.agora.envio.pessoas[0].cuida]).toEqual(['MUDOU', 'fiscal']);
    await nadaSaiu(casa);
    // Um ajuste também muda o que vai.
    const agora = await toque(casa);
    const mudou = async (c: any) => {
      await naVez(casa)(c);
      await c.query('insert into pacote_ajuste (tenant_id, validade, versao) values ($1, 15, 1)', [casa.t]);
    };
    expect(recusou((await p.cruzar(mudou, [() => mandar(casa, agora)]))[0])).toBe('MUDOU');
    await nadaSaiu(casa);
  });

  it('o e-mail que não saiu é dito, com o nome de quem espera; a fila o leva depois', async () => {
    const { casa, pessoas: [rita] } = await pequena(['Rita Moraes', 'fiscal'], ['Paulo Siqueira', 'folha']);
    correio.proximos.email.push(500);
    const r = await mandar(casa, await toque(casa));
    const [falhou, foi] = r.links[0].recado ? ['Rita', 'Paulo'] : ['Paulo', 'Rita'];
    expect(r.frase).toBe(`Mandado a ${foi}. ${falhou}: o e-mail ainda não saiu. O Regem tenta de novo sozinho.`);
    expect((await naTela(casa)).mandado!.pessoas.map((x) => x.link.recado)).toEqual(r.links.map((l) => l.recado));
    await q(`update pacote_recado set proxima_em = clock_timestamp() - interval '1 second' where tenant_id = $1 and situacao = 'na_fila'`, [casa.t]);
    await p.recados.levarOsQueFicaram(10, casa.t);
    expect([correio.emails.length, (await naTela(casa)).mandado!.pessoas.map((x) => x.link.recado)]).toEqual([2, [null, null]]);
    expect(correio.doEmail(rita.email).assunto).toBe('Pacote de dezembro de Rede de Teste');
  });

  it('o que impede é dito antes do PIN: ninguém confirmou, a loja sem WhatsApp, o servidor sem e-mail', async () => {
    const { casa, pessoas } = await pequena(['Rita Moraes', 'tudo']);
    const corpo = await toque(casa);
    await q('update pacote_pessoa set confirmado_em = null where id = $1', [pessoas[0].id]);
    await expect(mandar(casa, corpo)).rejects.toMatchObject(codigo('SEM_QUEM_RECEBA'));
    await q('update pacote_pessoa set confirmado_em = now() where id = $1', [pessoas[0].id]);
    const chave = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    await expect(mandar(casa, corpo)).rejects.toMatchObject(codigo('SEM_EMAIL'));
    process.env.RESEND_API_KEY = chave;
    await casa.semWhatsapp();
    await expect(mandar(casa, corpo)).rejects.toMatchObject(codigo('SEM_WHATSAPP'));
    expect(await errosDoPin(casa)).toBe(0);
    await nadaSaiu(casa);
  });

  it('do segundo mês em diante é só o PIN; a parte que ninguém recebe fica, e a tela diz', async () => {
    const { casa } = await pequena(['Rita Moraes', 'fiscal']);
    await casa.por('pacote_mes', { mes: '2026-11', mandado_em: as('2026-12-01') });
    const antes = await naTela(casa);
    expect([antes.envio!.digite, antes.envio!.semQuemReceba.map((x) => x.parte)]).toEqual([null, ['equipe', 'jornada']]);
    await mandar(casa, await toque(casa));
    const m = await naTela(casa);
    expect(m.partes.filter((x) => !x.para.length).map((x) => [x.id, x.situacao, x.porque]).sort()).toEqual([
      // Estas não estão ligadas nesta empresa: não é por falta de quem receba.
      ...['compra', 'emitidas', 'extrato', 'gorjeta', 'ponto'].map((x) => [x, 'desligada', null]),
      ...['equipe', 'jornada'].map((x) => [x, expect.stringMatching(/^(falta|pronta)$/), 'Não foi: ninguém do escritório recebe esta parte']),
    ].sort());
    expect((await q('select parte from pacote_parte where tenant_id = $1 and linhas is not null', [casa.t])).map((x) => x.parte).sort()).toEqual(['areceber', 'bebida', 'estoque', 'vendas']);
    // Sem a emissão ligada, a tela não diz "toda venda tem nota" de um mês que já foi.
    await expect(mes.semNota(casa.paulo, DEZEMBRO, {})).rejects.toMatchObject(codigo('PARTE_NAO_ENCONTRADA'));
  });

  it('só o presidente manda, e só o mês que fechou', async () => {
    const { casa } = await pequena(['Rita Moraes', 'tudo']);
    const corpo = await toque(casa);
    const marina = await casa.pessoa('Marina', 'gerente', true, { ver_valores: true });
    await expect(mandar(casa, corpo, marina)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    for (const outro of ['2026-11', '2027-01', 'dezembro']) await expect(envio.mandar(casa.paulo, outro, corpo)).rejects.toMatchObject(codigo('MES_NAO_ENCONTRADO'));
    await nadaSaiu(casa);
  });

  it('a falha de um arquivo não manda nada, e o log não leva o que havia nele', async () => {
    const { casa } = await pequena(['Rita Moraes', 'tudo']);
    const corpo = await toque(casa);
    const escrever = jest.spyOn(p.db, 'transaction').mockRejectedValueOnce(Object.assign(new Error('Failed query: Helena 52998224725'), { code: '57014' }));
    await expect(mandar(casa, corpo)).rejects.toMatchObject({ status: 503, ...codigo('NAO_MONTOU') });
    escrever.mockRestore();
    expect(logs.join('\n')).toContain('57014');
    expect(logs.join('\n')).not.toMatch(/52998224725|Helena/);
    await nadaSaiu(casa);
  });

  it('desligado, o envio não lê nem grava nada', async () => {
    const { casa } = await pequena(['Rita Moraes', 'tudo']);
    const corpo = await toque(casa);
    delete process.env.PACOTE_DO_CONTADOR;
    const [lido, transacao] = [jest.spyOn(p.db, 'execute'), jest.spyOn(p.db, 'transaction')];
    try {
      await expect(mandar(casa, corpo)).rejects.toMatchObject(codigo('PACOTE_INDISPONIVEL'));
      expect([lido.mock.calls.length, transacao.mock.calls.length]).toEqual([0, 0]);
    } finally {
      process.env.PACOTE_DO_CONTADOR = '1';
      lido.mockRestore();
      transacao.mockRestore();
    }
    await nadaSaiu(casa);
  });
});
