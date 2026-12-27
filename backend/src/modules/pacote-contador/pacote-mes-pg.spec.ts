import { BadRequestException, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigo, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { DEZEMBRO, montarPacote, SEGREDOS, type CasaDoPacote } from './pacote-banco.teste-spec';
import type { MesDoGerente, MesDoPresidente } from './pacote-mes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O mês na tela, antes do envio, contra o Postgres e com as leituras de verdade: o que o presidente vê, o que o gerente vê e o que não sai a ninguém. O mês
// mandado é da spec do envio (`pacote-envio-pg.spec.ts`), que o manda de verdade.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(180_000);

comBanco('o mês na tela (Postgres)', () => {
  const p = montarPacote('pacote_mes');
  const { q, mes, inserir } = p;
  const logs: string[] = [];
  let casa: CasaDoPacote;
  let marina: AuthUser;

  const doPresidente = async (consulta: Record<string, string> = {}, u: AuthUser = casa.paulo): Promise<MesDoPresidente> => (await mes.ver(u, null, consulta)) as MesDoPresidente;
  const doGerente = async (loja: string = casa.centro, consulta: Record<string, string> = {}): Promise<MesDoGerente> => (await mes.ver(marina, loja, consulta)) as MesDoGerente;
  const situacoes = (m: MesDoPresidente | MesDoGerente) => m.partes.map((x) => [x.id, x.situacao, x.porque]);

  beforeAll(async () => {
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((...a: unknown[]) => void logs.push(JSON.stringify(a)));
    await p.subir();
    casa = await p.novaEmpresa();
    await p.semearDezembro(casa);
    marina = await casa.pessoa('Marina', 'gerente', false, { ver_valores: true });
    await casa.recebe('Rita Moraes', 'fiscal');
    await casa.recebe('Paulo Siqueira', 'folha');
  });
  afterAll(async () => {
    await p.descer();
    jest.restoreAllMocks();
  });
  beforeEach(() => { logs.length = 0; });

  describe('o presidente', () => {
    it('vê as 11 partes, o que falta em cada uma, a soma e o que vai no envio', async () => {
      const m = await doPresidente();
      expect([m.quem, m.mes, m.nome, m.situacao, m.topo, m.mandado, m.correcao, m.primeiraVez, m.mudou, m.perguntas, m.avisos]).toEqual([
        'presidente', DEZEMBRO, 'Dezembro de 2026', 'falta', 'Rede de Teste · todas as lojas', null, null, null, [], [], [],
      ]);
      expect(situacoes(m)).toEqual([
        ['compra', 'falta', 'Loja Centro: 1 nota só com o resumo, sem o arquivo inteiro, e mais 1 coisa'],
        ['vendas', 'falta', 'Loja Centro: 1 conta de dezembro ainda aberta'],
        ['estoque', 'falta', expect.stringMatching(/^Loja Centro: 1 item com saldo ficou sem contar/)],
        ['extrato', 'falta', expect.stringMatching(/^Loja Norte: faltam 29, 30 e 31\/12$/)],
        ['ponto', 'falta', expect.stringMatching(/^Helena: sem a saída em 03\/12, e mais \d coisas?$/)],
        ['jornada', 'falta', 'Loja Centro: 2 pessoas sem a jornada no cadastro, e mais 2 coisas'],
        ['emitidas', 'pronta', null],
        ['bebida', 'pronta', null],
        ['areceber', 'pronta', null],
        ['gorjeta', 'desligada', null],
        ['equipe', 'pronta', null],
      ]);
      expect(m.partes.find((x) => x.id === 'emitidas')!.para).toEqual([{ id: expect.any(String), nome: 'Rita Moraes', cuida: 'fiscal' }]);
      expect(m.soma).toMatchObject({ venda: { centavos: 36_400, quantos: 9 }, notas: { centavos: 12_300, quantos: 3 }, taxaDeServico: 1_000 });
      expect(m.envio).toMatchObject({ quantas: 10, digite: 'enviar 10', impede: null, esperando: [], semQuemReceba: [], naoLigadas: [{ parte: 'gorjeta', nome: 'Gorjeta' }], valeAte: { dia: '2027-01-11' } });
      expect(m.envio!.pessoas.map((x) => [x.nome, x.partes])).toEqual([
        ['Rita Moraes', ['emitidas', 'compra', 'vendas', 'bebida', 'estoque', 'areceber', 'extrato']], ['Paulo Siqueira', ['ponto', 'equipe', 'jornada']],
      ]);
      expect(m.pin).toMatchObject({ tipo: expect.any(String) });
    });

    it('a parte que não está ligada vai dita no alto, e nenhum arquivo dela é prometido', async () => {
      const [faixa] = (await doPresidente()).faixas;
      expect([faixa.tom, faixa.texto, faixa.lista.some((l) => l.parte === 'gorjeta')]).toEqual(['ouro', 'Ainda não vai pelo Regem: gorjeta.', false]);
      const g = await mes.parte(casa.paulo, null, DEZEMBRO, 'gorjeta');
      expect([g.situacao, g.topo.texto, g.arquivos]).toEqual(['desligada', 'A divisão da gorjeta ainda não é feita no Regem.', []]);
    });

    it('a mesma leitura dá a mesma marca; uma venda a mais dá outra', async () => {
      const [a, b] = [await doPresidente(), await doPresidente({ situacao: 'falta', busca: 'nota' })];
      expect(b.envio!.versao).toBe(a.envio!.versao);
      const venda = await casa.noBalcao(casa.norte, '2026-12-30', '12:00', 5, 'dinheiro');
      const c = await doPresidente();
      await q('delete from comanda where id = $1', [venda]);
      expect([c.envio!.versao === a.envio!.versao, c.soma!.venda.centavos]).toEqual([false, 36_900]);
      expect((await doPresidente()).envio!.versao).toBe(a.envio!.versao);
    });

    it('os filtros mostram menos linhas, e as contagens contam o que a busca deixou', async () => {
      const todas = await doPresidente();
      const falta = await doPresidente({ situacao: 'falta' });
      expect(falta.partes).toEqual(todas.partes.filter((x) => x.situacao === 'falta'));
      expect(falta.contagens).toEqual(todas.contagens);
      expect((await doPresidente({ busca: 'NOTAS' })).partes.map((x) => x.id)).toEqual(['compra', 'emitidas']);
      const folha = await doPresidente({ lado: 'folha' });
      expect([folha.partes.map((x) => x.id), folha.contagens.todas]).toEqual([['ponto', 'jornada', 'gorjeta', 'equipe'], 4]);
      expect((await doPresidente({ situacao: 'recebida' })).partes).toEqual([]);
      for (const errada of [{ situacao: 'pronto' }, { lado: 'tudo' }, { busca: 'x'.repeat(61) }, { mes: '2026-13' }, { mes: '12/2026' }, { tenant: 'x' }] as Record<string, string>[])
        await expect(doPresidente(errada)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('a gaveta de uma parte: para quem vai, o que falta com o caminho, e os arquivos', async () => {
      const ponto = await mes.parte(casa.paulo, casa.norte, DEZEMBRO, 'ponto');
      expect([ponto.nome, ponto.sub, ponto.rotulo, ponto.topo.tom]).toEqual(['Ponto do mês', 'Dezembro de 2026 · para Paulo, folha', 'Falta alguma coisa', 'ouro']);
      expect(ponto.faltas.length).toBeGreaterThan(1);
      for (const f of ponto.faltas) expect(f).toEqual({ texto: expect.any(String), onde: { texto: expect.stringContaining('›'), rota: expect.stringMatching(/^\//) } });
      // A loja do seletor não corta a parte do presidente: o pacote é da empresa inteira.
      expect(ponto.arquivos.map((a) => a.nome)).toEqual(['ponto-centro.pdf', 'ponto-norte.pdf', 'horas-e-faltas.xlsx']);
      expect(ponto.mudou).toEqual([]);
      const emitidas = await mes.parte(casa.paulo, null, DEZEMBRO, 'emitidas');
      expect([emitidas.topo, emitidas.acao]).toEqual([{ tom: 'ok', titulo: 'Pronta', texto: 'Nada falta nesta parte.' }, { texto: expect.any(String), onde: expect.any(Object) }]);
    });

    it('as vendas sem nota: o total, por motivo, e uma a uma', async () => {
      const s = await mes.semNota(casa.paulo, DEZEMBRO, {});
      expect([s.titulo, s.topo, s.onde.rota, s.pagina, s.paginas]).toEqual([
        '6 vendas sem nota', { tom: 'aviso', titulo: 'R$ 241,00 sem nota', texto: 'Vai no pacote do jeito que está, numa folha à parte.' }, '/notas', 1, 1,
      ]);
      expect(s.grupos.reduce((n, g) => n + g.centavos, 0)).toBe(24_100);
      expect([s.vendas!.length, s.vendas!.reduce((n, v) => n + v.centavos, 0)]).toEqual([6, 24_100]);
      expect(s.vendas!.find((v) => v.nota)).toMatchObject({ loja: 'Loja Centro', em: expect.stringMatching(/Z$/), nota: { serie: 1, numero: expect.any(Number) } });
      expect((await mes.semNota(casa.paulo, DEZEMBRO, { pagina: '2' })).vendas).toEqual([]);
      for (const pagina of ['0', '-1', '1.5', 'x']) await expect(mes.semNota(casa.paulo, DEZEMBRO, { pagina })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('o gerente', () => {
    const todasAsRespostas = async (loja: string): Promise<unknown[]> => {
      const m = await doGerente(loja);
      return [m, ...(await Promise.all(m.partes.map((x) => mes.parte(marina, loja, DEZEMBRO, x.id))))];
    };

    it('vê as 4 partes da loja dele, com o que falta nela, e que o envio é do presidente', async () => {
      const [centro, norte] = [await doGerente(casa.centro), await doGerente(casa.norte)];
      expect([centro.quem, centro.topo, centro.situacao, norte.topo]).toEqual(['gerente', 'Loja Centro', 'falta', 'Loja Norte']);
      expect(centro.partes.map((x) => x.id).sort()).toEqual(['equipe', 'estoque', 'jornada', 'ponto']);
      expect([centro.faixas[0].titulo, norte.faixas[0].titulo]).toEqual([expect.stringMatching(/^Faltam? \d+ coisas? da Loja Centro$/), expect.stringMatching(/^Faltam? \d+ coisas? da Loja Norte$/)]);
      expect(JSON.stringify(centro)).toMatch(/Helena/);
      expect(JSON.stringify(centro)).not.toMatch(/Igor|Carla/);
      expect(JSON.stringify(norte)).not.toMatch(/Helena/);
    });

    it('não recebe valor, contato, quem recebe nem o envio, em nenhuma resposta', async () => {
      for (const loja of [casa.centro, casa.norte])
        for (const r of await todasAsRespostas(loja)) {
          const texto = semSorteio(r);
          expect(texto).not.toMatch(/R\$|contabilhorizonte|Rita|Siqueira|enviar|"soma"|"envio"|"pin"|"mandado"/);
          expect(texto.match(/"centavos":(?!null)[^,}]+/g)).toBeNull();
        }
    });

    it('a gaveta é a da loja dele, e a parte que não é dele não existe', async () => {
      const ponto = await mes.parte(marina, casa.centro, DEZEMBRO, 'ponto');
      expect(ponto.sub).toBe('Dezembro de 2026 · Loja Centro');
      for (const parte of ['vendas', 'emitidas', 'extrato', 'gorjeta', 'areceber', 'bebida', 'compra']) await expect(mes.parte(marina, casa.centro, DEZEMBRO, parte)).rejects.toMatchObject(codigo('PARTE_NAO_ENCONTRADA'));
      await expect(mes.semNota(marina, DEZEMBRO, {})).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    });

    it('sem loja numa empresa de várias, ou com a loja de outra empresa, não vê nada', async () => {
      const vizinha = await p.novaEmpresa();
      for (const loja of [null, vizinha.centro, 'nao-e-um-id']) {
        await expect(mes.ver(marina, loja, {})).rejects.toMatchObject(codigo('SEM_LOJA'));
        await expect(mes.parte(marina, loja, DEZEMBRO, 'ponto')).rejects.toMatchObject(codigo('SEM_LOJA'));
      }
    });
  });

  it('quem não é presidente nem gerente não vê o pacote, e o suporte da DMS também não', async () => {
    for (const categoria of ['supervisao', 'execucao', 'suporte'] as const) {
      const u = { ...casa.paulo, categoria } as AuthUser;
      for (const porta of [() => mes.ver(u, casa.centro, {}), () => mes.parte(u, casa.centro, DEZEMBRO, 'ponto')]) await expect(porta()).rejects.toMatchObject(codigo('SO_PRESIDENTE_E_GERENTE'));
      await expect(mes.semNota(u, DEZEMBRO, {})).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    }
  });

  it('nenhuma resposta leva o motivo de um afastamento, de uma saída ou de um cancelamento', async () => {
    const m = await doPresidente();
    const tudo = JSON.stringify([m, await mes.semNota(casa.paulo, DEZEMBRO, {}), ...(await Promise.all(m.partes.map((x) => mes.parte(casa.paulo, null, DEZEMBRO, x.id))))]);
    for (const segredo of Object.values(SEGREDOS)) expect(tudo).not.toContain(segredo);
    // A palavra só aparece na frase do que nunca vai.
    const semAFrase = tudo.replace('O motivo do afastamento e a foto do atestado. É dado de saúde. Quem precisa do atestado pede à pessoa.', '');
    expect(semAFrase).not.toMatch(/atestado|529\.?982|111\.?444/i);
  });

  it('só existe o último mês que fechou, ou um que o Regem já montou; parte de fora do mês não existe', async () => {
    for (const outro of ['2026-11', '2027-01', '2027-02']) {
      await expect(doPresidente({ mes: outro })).rejects.toMatchObject(codigo('MES_NAO_ENCONTRADO'));
      await expect(mes.parte(casa.paulo, null, outro, 'vendas')).rejects.toMatchObject(codigo('MES_NAO_ENCONTRADO'));
      await expect(mes.semNota(casa.paulo, outro, {})).rejects.toMatchObject(codigo('MES_NAO_ENCONTRADO'));
    }
    for (const torto of ["2026-12' or 1=1", '', 'dezembro']) await expect(mes.parte(casa.paulo, null, torto, 'vendas')).rejects.toMatchObject(codigo('MES_NAO_ENCONTRADO'));
    for (const parte of ['nada', '', 'Vendas']) await expect(mes.parte(casa.paulo, null, DEZEMBRO, parte)).rejects.toMatchObject(codigo('PARTE_NAO_ENCONTRADA'));
    // Novembro montado e não mandado: aparece, sem as partes que só existem em dezembro.
    const novembro = await inserir('pacote_mes', { tenant_id: casa.t, mes: '2026-11' });
    const m = await doPresidente({ mes: '2026-11' });
    expect([m.nome, m.partes.map((x) => x.id).sort()]).toEqual(['Novembro de 2026', ['bebida', 'compra', 'emitidas', 'equipe', 'extrato', 'gorjeta', 'ponto', 'vendas']]);
    await expect(mes.parte(casa.paulo, null, '2026-11', 'estoque')).rejects.toMatchObject(codigo('PARTE_NAO_ENCONTRADA'));
    await q('delete from pacote_mes where id = $1', [novembro]);
  });

  it('o que o presidente desliga em Ajustes sai da lista e do envio', async () => {
    await q(`insert into pacote_ajuste (tenant_id, extrato, regime) values ($1, false, 'competencia')`, [casa.t]);
    const m = await doPresidente();
    await q('delete from pacote_ajuste where tenant_id = $1', [casa.t]);
    expect([m.partes.length, m.partes.some((x) => ['extrato', 'areceber'].includes(x.id)), m.envio!.quantas]).toEqual([9, false, 8]);
  });

  it('a primeira vez: o presidente recebe o contador do cadastro, e o gerente, que ainda não começou; as partes nem são lidas', async () => {
    const nova = await p.novaEmpresa();
    await nova.contador('Rita Moraes', 'rita@contabilhorizonte.exemplo');
    const gerente = await nova.pessoa('Marina', 'gerente', false);
    const ler = jest.spyOn(p.fontes, 'ler');
    const m = await doPresidente({}, nova.paulo);
    expect([m.situacao, m.partes, m.soma, m.envio, m.faixas, m.primeiraVez!.sugestao]).toEqual([
      'primeira_vez', [], null, null, [], { nome: 'Rita Moraes', email: 'rita@contabilhorizonte.exemplo', finalDoWhatsapp: '00', falta: [], marca: expect.any(String) },
    ]);
    const g = (await mes.ver(gerente, nova.centro, {})) as MesDoGerente;
    expect([g.situacao, g.partes, g.faixas]).toEqual(['primeira_vez', [], [{ tom: 'info', titulo: 'O pacote ainda não começou', texto: 'Quem liga e escolhe quem recebe é o presidente.', lista: [] }]]);
    expect(semSorteio(g)).not.toMatch(/Rita|contabilhorizonte/);
    expect(ler).not.toHaveBeenCalled();
    ler.mockRestore();
  });

  it('o que impede o envio é dito antes: ninguém confirmou, a loja sem WhatsApp', async () => {
    const nova = await p.novaEmpresa();
    const { id } = await nova.recebe('Rita Moraes', 'tudo');
    await nova.semWhatsapp();
    expect((await doPresidente({}, nova.paulo)).envio!.impede).toMatchObject({ code: 'SEM_WHATSAPP' });
    await q('update pacote_pessoa set confirmado_em = null where id = $1', [id]);
    expect((await doPresidente({}, nova.paulo)).envio).toMatchObject({ quantas: 0, impede: { code: 'SEM_QUEM_RECEBA' }, esperando: [{ id, nome: 'Rita Moraes' }] });
  });

  it('uma empresa não vê a outra', async () => {
    const vizinha = await p.novaEmpresa();
    await vizinha.recebe('Ivo Braga', 'tudo');
    const m = await doPresidente({}, vizinha.paulo);
    expect(m.soma!.venda).toEqual({ centavos: 0, quantos: 0 });
    // Sem a emissão ligada não há venda "sem nota": a tela não diz que está tudo com nota.
    await expect(mes.semNota(vizinha.paulo, DEZEMBRO, {})).rejects.toMatchObject(codigo('PARTE_NAO_ENCONTRADA'));
    expect(JSON.stringify(m)).not.toMatch(/Rita|Siqueira|Helena/);
    await inserir('pacote_mes', { tenant_id: vizinha.t, mes: '2026-10' });
    await expect(doPresidente({ mes: '2026-10' })).rejects.toMatchObject(codigo('MES_NAO_ENCONTRADO'));
  });

  it('ler não grava nada; quando a leitura falha, a tela diz, e o log não leva o que o banco respondeu', async () => {
    expect((await q('select count(*)::int as n from pacote_mes where tenant_id = $1', [casa.t]))[0].n).toBe(0);
    const ler = jest.spyOn(p.fontes, 'ler').mockRejectedValue(Object.assign(new Error('Failed query: select cpf 52998224725 Helena'), { code: '57014' }));
    await expect(doPresidente()).rejects.toMatchObject({ status: 503, ...codigo('NAO_MONTOU') });
    ler.mockRestore();
    expect(logs.join('\n')).toContain('57014');
    expect(logs.join('\n')).not.toMatch(/52998224725|Helena/);
  });

  it('desligado, nenhuma porta lê o banco', async () => {
    delete process.env.PACOTE_DO_CONTADOR;
    const [lido, transacao] = [jest.spyOn(p.db, 'execute'), jest.spyOn(p.db, 'transaction')];
    try {
      for (const porta of [() => mes.ver(casa.paulo, null, {}), () => mes.ver(marina, casa.centro, {}), () => mes.parte(casa.paulo, null, DEZEMBRO, 'vendas'), () => mes.semNota(casa.paulo, DEZEMBRO, {})])
        await expect(porta()).rejects.toMatchObject(codigo('PACOTE_INDISPONIVEL'));
      expect([lido.mock.calls.length, transacao.mock.calls.length]).toEqual([0, 0]);
    } finally {
      process.env.PACOTE_DO_CONTADOR = '1';
      lido.mockRestore();
      transacao.mockRestore();
    }
  });
});
