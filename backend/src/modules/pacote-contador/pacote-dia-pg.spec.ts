import { Logger } from '@nestjs/common';
import { codigo, PIN, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { DEZEMBRO, HOJE, montarPacote, type CasaDoPacote } from './pacote-banco.teste-spec';
import { A_SAIDA, cenasDoPacote, FOLHA, OS_ARQUIVOS_DA_FOLHA } from './pacote-cena.teste-spec';
import type { Volta } from './pacote-dia.service';
import type { MesDoPresidente } from './pacote-mes.service';
import { lerRetratos, resumosDasPartes } from './pacote.guardado';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DIA DO PACOTE, contra o Postgres: a leitura da manhã, a cobrança do recibo, o que tem prazo para sair do banco e a fila. O relógio do teste anda de um dia para o
// outro, e o que vence pelo relógio do banco chega junto. Só o Resend, o WhatsApp e a Secullum são de mentira.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(240_000);

const NADA: Volta = { apagados: 0, papeis: 0, voltasApagadas: 0, resumidos: 0, montados: 0, comparados: 0, cobrancas: 0, recados: 0, falhas: 0 };

comBanco('o que o Regem faz sozinho com o pacote (Postgres)', () => {
  const p = montarPacote('pacote_dia');
  const { q, correio, envio, pagina, irPara } = p;
  const { naTela, guardado, mandarOMes, cena, sairAs, corrigir, toque, abrir, doEmail, daTrilha } = cenasDoPacote(p);
  const logs: string[] = [];
  const lerDeVerdade = p.mes.aoVivo.bind(p.mes);
  let leituras: jest.SpyInstance;

  const volta = (casa: CasaDoPacote): Promise<Volta> => p.dia.umaVolta(casa.t);
  const naVez = (casa: CasaDoPacote) => (c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pacote:${casa.t}`]);
  /** A empresa já escolheu quem recebe, e dezembro ainda não foi. */
  const aMandar = async (): Promise<CasaDoPacote> => {
    const casa = await p.novaEmpresa();
    await casa.recebe('Rita Moraes', 'tudo');
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    return casa;
  };
  const ajustar = (casa: CasaDoPacote, coluna: string, valor: unknown) => q(`insert into pacote_ajuste (tenant_id, ${coluna}) values ($1, $2)`, [casa.t, valor]);
  /** Alguma coisa acontece enquanto a próxima leitura do mês corre. */
  const noMeioDaLeitura = (fazer: () => Promise<unknown>): void => void leituras.mockImplementationOnce(async (o: any) => {
    const lido = await lerDeVerdade(o);
    await fazer();
    return lido;
  });
  const paraQuem = (): string[] => correio.emails.map((e) => e.para);

  beforeAll(async () => {
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((...a: unknown[]) => void logs.push(JSON.stringify(a)));
    await p.subir();
  });
  afterAll(async () => {
    await p.descer();
    jest.restoreAllMocks();
  });
  beforeEach(() => {
    correio.limpar();
    logs.length = 0;
    leituras = jest.spyOn(p.mes, 'aoVivo');
  });
  afterEach(async () => {
    leituras.mockRestore();
    process.env.PACOTE_DO_CONTADOR = '1';
    process.env.RESEND_API_KEY = 'chave-de-teste';
    await irPara(HOJE);
  });

  describe('a montagem', () => {
    it('no dia 1º, às 7 horas; uma vez no dia, e de novo no dia seguinte, com o que mudou', async () => {
      const casa = await aMandar();
      await irPara('2027-01-01', '06:59');
      expect([await volta(casa), leituras.mock.calls]).toEqual([NADA, []]);

      await irPara('2027-01-01', '07:00');
      expect(await volta(casa)).toEqual({ ...NADA, montados: 1 });
      const m = await guardado(casa);
      expect(m).toMatchObject({ lidoDia: '2027-01-01', mandadoEm: null, empresa: null });
      expect([m.soma!.venda, m.faltas > 0]).toEqual([{ centavos: 4000, quantos: 1 }, true]);
      const partes = await lerRetratos(p.db, casa.t, m.id);
      expect([partes.length, partes.every((x) => x.linhas === null)]).toEqual([11, true]);
      expect(await daTrilha(casa, 'montado')).toEqual([{ detalhe: { faltas: m.faltas }, sozinho: true }]);

      expect(await volta(casa)).toEqual(NADA);
      expect(leituras).toHaveBeenCalledTimes(1);

      await casa.noBalcao(casa.centro, '2026-12-11', '12:00', 10, 'dinheiro');
      await irPara('2027-01-02', '07:00');
      expect(await volta(casa)).toEqual({ ...NADA, montados: 1 });
      const depois = await guardado(casa);
      expect([depois.lidoDia, depois.soma!.venda.centavos, depois.lidoEm! > m.lidoEm!]).toEqual(['2027-01-02', 5000, true]);
      expect(await daTrilha(casa, 'montado')).toHaveLength(1);
      expect(correio.emails).toEqual([]);
    });

    it('no dia que o presidente escolheu; a volta que não rodou naquele dia não perde o mês', async () => {
      const [no3, parada] = [await aMandar(), await aMandar()];
      await ajustar(no3, 'dia_de_montar', 3);
      for (const [dia, hora, montados] of [['2027-01-02', '12:00', 0], ['2027-01-03', '06:59', 0], ['2027-01-03', '07:00', 1]] as const) {
        await irPara(dia, hora);
        expect([dia, hora, (await volta(no3)).montados]).toEqual([dia, hora, montados]);
      }
      await irPara('2027-01-28', '15:00');
      expect(await volta(parada)).toEqual({ ...NADA, montados: 1 });
      expect((await guardado(parada)).mes).toBe(DEZEMBRO);
    });

    it('sem ninguém escolhido, ou com a empresa apagada, nada é lido', async () => {
      const [ninguem, apagada] = [await p.novaEmpresa(), await aMandar()];
      await q('update empresa set deleted_at = now() where id = $1', [apagada.t]);
      expect([await volta(ninguem), await volta(apagada), leituras.mock.calls]).toEqual([NADA, NADA, []]);
      await ninguem.recebe('Ivo Braga', 'fiscal');
      expect((await volta(ninguem)).montados).toBe(1);
    });

    it('o que acontece enquanto ela lê vale mais: o mês que foi mandado não é tocado, e com outros ajustes ela lê de novo', async () => {
      const casa = await aMandar();
      noMeioDaLeitura(() => mandarOMes(casa));
      expect(await volta(casa)).toEqual(NADA);
      const m = await guardado(casa);
      const vendas = (await lerRetratos(p.db, casa.t, m.id, ['vendas']))[0];
      expect([m.mandadoEm !== null, vendas.linhas!.linhas.length > 0, await daTrilha(casa, 'montado')]).toEqual([true, true, []]);

      const outra = await aMandar();
      noMeioDaLeitura(() => p.ajustes.mudar(outra.paulo, { versao: 0, ponto: false }));
      expect(await volta(outra)).toEqual(NADA);
      expect(await volta(outra)).toEqual({ ...NADA, montados: 1 });
      expect((await resumosDasPartes(p.db, outra.t, (await guardado(outra)).id)).map((x) => x.parte)).not.toContain('ponto');
    });
  });

  it('duas instâncias ao mesmo tempo, no meio de um deploy: cada coisa acontece uma vez', async () => {
    const asDuas = async (casa: CasaDoPacote): Promise<Volta> => {
      const [a, b] = ((await p.cruzar(naVez(casa), [() => volta(casa), () => volta(casa)])) as PromiseFulfilledResult<Volta>[]).map((r) => r.value);
      return Object.fromEntries(Object.keys(NADA).map((k) => [k, a[k as keyof Volta] + b[k as keyof Volta]])) as Volta;
    };
    const nova = await aMandar();
    expect([await asDuas(nova), (await daTrilha(nova, 'montado')).length]).toEqual([{ ...NADA, montados: 1 }, 1]);

    const { casa } = await cena();
    await irPara('2027-01-07', '07:00');
    expect([await asDuas(casa), correio.emails.length]).toEqual([{ ...NADA, comparados: 1, cobrancas: 2 }, 2]);
    await irPara('2027-01-12', '00:01');
    expect([await asDuas(casa), (await daTrilha(casa, 'arquivos_apagados')).length]).toEqual([{ ...NADA, apagados: 1 }, 1]);
    await irPara('2027-01-21', '00:01');
    expect([await asDuas(casa), (await daTrilha(casa, 'ponto_resumido')).length]).toEqual([{ ...NADA, resumidos: 1 }, 1]);
  });

  describe('uma empresa e as outras', () => {
    it('a que falha não para as outras, espera a vez dela, e o log não leva o que havia na consulta', async () => {
      const [falha, boa] = [await aMandar(), await aMandar()];
      leituras.mockImplementation(async (o: any) => {
        if (o.tenantId === falha.t) throw Object.assign(new Error('Helena Castro bateu às 17:03'), { code: '57014' });
        return lerDeVerdade(o);
      });
      expect((await p.dia.umaVolta()).falhas).toBe(1);
      const daFalha = async (): Promise<any> => (await q(`select erros, lido_dia, round(extract(epoch from proxima_em - clock_timestamp()) / 60)::int as minutos from pacote_mes where tenant_id = $1`, [falha.t]))[0];
      expect(await daFalha()).toEqual({ erros: 1, lido_dia: null, minutos: 5 });
      expect((await guardado(boa)).lidoDia).toBe(HOJE);
      expect(logs.filter((x) => x.includes(falha.t))).toEqual([JSON.stringify([`Não deu para ler o mês da empresa ${falha.t}, no pacote do contador: 57014`])]);
      expect(logs.join()).not.toContain('Helena');

      leituras.mockClear();
      await irPara(HOJE, '09:04');
      expect([await volta(falha), leituras.mock.calls]).toEqual([NADA, []]);
      // A espera cresce até 4 horas, e fica nela.
      let hora = 9 * 60 + 4;
      for (const [erros, minutos] of [[2, 15], [3, 60], [4, 240], [5, 240]]) {
        const [{ falta }] = await q('select ceil(extract(epoch from proxima_em - clock_timestamp()) / 60)::int as falta from pacote_mes where tenant_id = $1', [falha.t]);
        hora += falta;
        await irPara(HOJE, `${String(Math.floor(hora / 60)).padStart(2, '0')}:${String(hora % 60).padStart(2, '0')}`);
        expect((await volta(falha)).falhas).toBe(1);
        expect(await daFalha()).toMatchObject({ erros, minutos });
      }
      leituras.mockImplementation(lerDeVerdade);
      await irPara('2027-01-05', '07:00');
      expect((await volta(falha)).montados).toBe(1);
      expect(await daFalha()).toMatchObject({ erros: 0, minutos: null });
    });

    it('duas de cada vez, por mais que haja', async () => {
      const casas = [await aMandar(), await aMandar(), await aMandar(), await aMandar()];
      let [agora, maior] = [0, 0];
      leituras.mockImplementation(async (o: any) => {
        maior = Math.max(maior, ++agora);
        try {
          return await lerDeVerdade(o);
        } finally {
          agora--;
        }
      });
      expect((await p.dia.umaVolta()).montados).toBeGreaterThanOrEqual(4);
      expect(maior).toBe(2);
      for (const casa of casas) expect((await guardado(casa)).lidoDia).toBe(HOJE);
    });
  });

  describe('a comparação do mês que já foi', () => {
    it('uma vez por dia, até o dia 20; o que o mês guarda do dia do envio fica como está', async () => {
      const c = await cena();
      const { casa } = c;
      const antes = await guardado(casa);
      await irPara('2027-01-05', '07:00');
      await sairAs(c, '2026-12-21', '23:00');
      expect(await volta(casa)).toEqual({ ...NADA, comparados: 1 });
      const m = await naTela(casa);
      expect([m.mudou, m.mandado!.vistoEm]).toEqual([[{ parte: 'ponto', ...A_SAIDA, em: expect.any(String) }], '2027-01-05']);
      expect(await guardado(casa)).toEqual({ ...antes, lidoDia: '2027-01-05' });
      expect(await daTrilha(casa, 'mudou')).toEqual([{ detalhe: { linhas: 1, partes: ['ponto'] }, sozinho: true }]);

      leituras.mockClear();
      expect([await volta(casa), leituras.mock.calls]).toEqual([NADA, []]);
      await irPara('2027-01-20', '23:59');
      expect((await volta(casa)).comparados).toBe(1);
      await irPara('2027-01-21', '07:00');
      expect((await volta(casa)).comparados).toBe(0);
      expect((await naTela(casa)).mandado!.vistoEm).toBe('2027-01-20');
    });

    it('a correção mandada enquanto ela lia: nada se grava, e a volta seguinte compara de novo', async () => {
      const { casa } = await cena();
      noMeioDaLeitura(() => q('update pacote_mes set versao = versao + 1 where tenant_id = $1', [casa.t]));
      expect([await volta(casa), (await guardado(casa)).lidoDia]).toEqual([NADA, null]);
      expect([(await volta(casa)).comparados, (await guardado(casa)).lidoDia]).toEqual([1, HOJE]);
    });
  });

  describe('a cobrança do recibo', () => {
    it('no 3º e no 7º dia, por e-mail, só de quem ainda não confirmou', async () => {
      const { casa, quem: [rita, paulo] } = await cena();
      for (const [dia, hora] of [['2027-01-06', '20:00'], ['2027-01-07', '06:59']]) {
        await irPara(dia, hora);
        expect((await volta(casa)).cobrancas).toBe(0);
      }
      await irPara('2027-01-07', '07:00');
      expect((await volta(casa)).cobrancas).toBe(2);
      expect(paraQuem()).toEqual([rita.email, paulo.email]);
      expect(correio.doEmail(rita.email)).toMatchObject({ assunto: 'Falta o seu "Recebi" de dezembro: Rede de Teste' });
      expect(correio.doEmail(rita.email).texto).toContain('O pacote de dezembro está na sua página desde 04/01.');
      expect(await daTrilha(casa, 'cobrada')).toEqual([{ detalhe: { de: 'mes' }, sozinho: true }, { detalhe: { de: 'mes' }, sozinho: true }]);
      expect((await volta(casa)).cobrancas).toBe(0);

      const { sessao } = await abrir(rita);
      await pagina.recebi(rita.endereco, sessao);
      correio.limpar();
      await irPara('2027-01-10', '12:00');
      expect((await volta(casa)).cobrancas).toBe(0);
      await irPara('2027-01-11', '07:00');
      expect([(await volta(casa)).cobrancas, paraQuem()]).toEqual([1, [paulo.email]]);
      await irPara('2027-01-15', '07:00');
      expect([(await volta(casa)).cobrancas, paraQuem()]).toEqual([0, [paulo.email]]);
    });

    it('sábado e domingo não: o que venceu neles sai na segunda, uma vez só', async () => {
      await irPara('2027-01-06', '10:00');
      const { casa, quem } = await cena();
      for (const [dia, cobrancas] of [['2027-01-09', 0], ['2027-01-10', 0], ['2027-01-11', 2], ['2027-01-12', 0], ['2027-01-13', 2], ['2027-01-14', 0]] as const) {
        await irPara(dia, '10:00');
        expect([dia, (await volta(casa)).cobrancas]).toEqual([dia, cobrancas]);
      }
      expect(paraQuem()).toEqual([...quem, ...quem].map((x) => x.email));
    });

    it('do jeito que o presidente ajustou; a que ele já fez à mão conta', async () => {
      const [no5, nunca, aMao] = [await cena(), await cena(), await cena()];
      await ajustar(no5.casa, 'cobranca', '5');
      await ajustar(nunca.casa, 'cobranca', 'nunca');
      const { casa, quem: [rita] } = aMao;
      await irPara('2027-01-07', '06:30');
      await envio.cobrar(casa.paulo, DEZEMBRO, { pessoaId: rita.id, chave: '11111111-1111-4111-8111-111111111111', texto: 'Consegue olhar hoje?' });
      await irPara('2027-01-07', '07:00');
      expect([(await volta(casa)).cobrancas, (await volta(no5.casa)).cobrancas, (await volta(nunca.casa)).cobrancas]).toEqual([1, 0, 0]);
      expect(paraQuem()).toEqual([rita.email, aMao.quem[1].email]);
      await irPara('2027-01-11', '07:00');
      expect([(await volta(no5.casa)).cobrancas, (await volta(nunca.casa)).cobrancas]).toEqual([2, 0]);
    });

    it('a que ficou semanas para trás não sai: o link já é antigo demais para um lembrete', async () => {
      const [noLimite, passou] = [await cena(undefined, (x) => ajustar(x.casa, 'validade', 15)), await cena(undefined, (x) => ajustar(x.casa, 'validade', 15))];
      await irPara('2027-01-18', '07:00');
      expect((await volta(noLimite.casa)).cobrancas).toBe(2);
      await irPara('2027-01-19', '07:00');
      expect((await volta(passou.casa)).cobrancas).toBe(0);
    });

    it('conta do último link: a correção tem os dias dela, e o e-mail fala dela', async () => {
      const c = await cena();
      const { casa, quem: [rita, paulo] } = c;
      for (const x of [rita, paulo]) await pagina.recebi(x.endereco, (await abrir(x)).sessao);
      await irPara('2027-01-05', '07:00');
      await sairAs(c, '2026-12-21', '23:00');
      await volta(casa);
      await corrigir(c, await toque(c));
      correio.limpar();
      await irPara('2027-01-07', '07:00');
      expect((await volta(casa)).cobrancas).toBe(0);
      await irPara('2027-01-08', '07:00');
      expect([(await volta(casa)).cobrancas, paraQuem()]).toEqual([1, [paulo.email]]);
      expect(correio.doEmail(paulo.email).texto).toContain('A correção de dezembro está na sua página desde 05/01.');
      expect(await daTrilha(casa, 'cobrada')).toEqual([{ detalhe: { de: 'correcao' }, sozinho: true }]);
    });

    it('não sai com o link parado, sem o contato conferido nem sem o e-mail do Regem ligado; e a que esperava a vez confere de novo', async () => {
      const { casa, quem: [rita, paulo] } = await cena();
      await irPara('2027-01-07', '07:00');
      delete process.env.RESEND_API_KEY;
      expect((await volta(casa)).cobrancas).toBe(0);
      expect(await q(`select 1 from pacote_recado where tenant_id = $1 and tipo = 'cobranca'`, [casa.t])).toEqual([]);
      process.env.RESEND_API_KEY = 'chave-de-teste';

      const [de] = await q(`select v.id::text as "envioId", v.mes_id::text as "mesId" from pacote_envio v where v.tenant_id = $1 and v.pessoa_id = $2`, [casa.t, rita.id]);
      await pagina.recebi(rita.endereco, (await abrir(rita)).sessao);
      expect(await envio.cobrarNoDia(casa.t, { ...de, mes: DEZEMBRO, pessoaId: rita.id, dias: 3 })).toBe(false);
      const outro = await envio.outroLink(casa.paulo, DEZEMBRO, {
        pessoaId: paulo.id, chave: '22222222-2222-4222-8222-222222222222', partes: (await naTela(casa)).mandado!.pessoas.find((x) => x.id === paulo.id)!.outro!.partes,
      });
      expect(outro.links).toHaveLength(1);
      const [velho] = await q(`select v.id::text as "envioId", v.mes_id::text as "mesId" from pacote_envio v where v.pessoa_id = $1 and v.parado_em is not null`, [paulo.id]);
      expect(await envio.cobrarNoDia(casa.t, { ...velho, mes: DEZEMBRO, pessoaId: paulo.id, dias: 3 })).toBe(false);

      correio.limpar();
      const comContato = await cena();
      await q(`update pacote_envio set parado_em = clock_timestamp(), parado_porque = 'erros' where pessoa_id = $1`, [comContato.quem[0].id]);
      await q('update pacote_pessoa set confirmado_em = null where id = $1', [comContato.quem[1].id]);
      correio.limpar();
      await irPara('2027-01-11', '07:00');
      expect([(await volta(comContato.casa)).cobrancas, paraQuem()]).toEqual([0, []]);
    });
  });

  describe('o que tem prazo', () => {
    const osArquivos = (casa: CasaDoPacote): Promise<any[]> =>
      q('select nome, conteudo is not null as tem, apagado_em is not null as apagado, sha256 is not null as prova from pacote_arquivo where tenant_id = $1 and pessoal order by nome', [casa.t]);
    const apagados = OS_ARQUIVOS_DA_FOLHA.map((nome) => ({ nome, tem: false, apagado: true, prova: true }));

    it('vencidos os links, os arquivos da equipe se apagam; o nome e a prova ficam, e os do fiscal também', async () => {
      const { casa } = await cena();
      const doFiscal = await q('select nome from pacote_arquivo where tenant_id = $1 and not pessoal and conteudo is not null order by nome', [casa.t]);
      await irPara('2027-01-11', '23:59');
      expect((await volta(casa)).apagados).toBe(0);
      expect((await osArquivos(casa)).every((x) => x.tem)).toBe(true);

      await irPara('2027-01-12', '00:01');
      expect(await volta(casa)).toEqual({ ...NADA, apagados: 1 });
      expect(await osArquivos(casa)).toEqual(apagados);
      expect(await q('select nome from pacote_arquivo where tenant_id = $1 and not pessoal and conteudo is not null order by nome', [casa.t])).toEqual(doFiscal);
      expect([doFiscal.length > 0, await daTrilha(casa, 'arquivos_apagados')]).toEqual([true, [{ detalhe: { partes: ['ponto', 'jornada'] }, sozinho: true }]]);
      expect(await volta(casa)).toEqual(NADA);
    });

    it('um link no prazo segura, mesmo parado; e o que ainda vale de outra pessoa também', async () => {
      const [parado, comOutro] = [await cena(), await cena()];
      await q(`update pacote_envio set parado_em = clock_timestamp(), parado_porque = 'erros' where pessoa_id = $1`, [parado.quem[1].id]);
      await irPara('2027-01-09', '12:00');
      expect((await volta(parado.casa)).apagados).toBe(0);
      const { casa, quem: [, paulo] } = comOutro;
      await envio.outroLink(casa.paulo, DEZEMBRO, {
        pessoaId: paulo.id, chave: '33333333-3333-4333-8333-333333333333', partes: (await naTela(casa)).mandado!.pessoas.find((x) => x.id === paulo.id)!.outro!.partes,
      });
      await irPara('2027-01-12', '00:01');
      expect([(await volta(parado.casa)).apagados, (await volta(casa)).apagados]).toEqual([1, 0]);
      await irPara('2027-01-17', '00:01');
      expect((await volta(casa)).apagados).toBe(1);
    });

    it('com o pacote desligado, ou com a empresa apagada, o prazo continua; e nada mais é lido nem mandado', async () => {
      const [desligada, apagada] = [await cena(), await cena()];
      await q('update empresa set deleted_at = now() where id = $1', [apagada.casa.t]);
      await irPara('2027-01-12', '09:00');
      expect(await volta(apagada.casa)).toEqual({ ...NADA, apagados: 1 });
      delete process.env.PACOTE_DO_CONTADOR;
      leituras.mockClear();
      const banco = jest.spyOn(p.recados, 'levarOsQueFicaram');
      expect(await volta(desligada.casa)).toEqual({ ...NADA, apagados: 1 });
      expect([leituras.mock.calls, banco.mock.calls, correio.emails]).toEqual([[], [], []]);
      banco.mockRestore();
      expect(await osArquivos(desligada.casa)).toEqual(apagados);
    });

    it('passado o dia 20, do ponto fica só o total de cada pessoa, uma vez', async () => {
      const { casa, helena } = await cena();
      const antes = await guardado(casa);
      const doPonto = async () => (await lerRetratos(p.db, casa.t, antes.id, ['ponto']))[0].linhas!;
      await irPara('2027-01-20', '23:59');
      expect(await volta(casa)).toMatchObject({ resumidos: 0, comparados: 1 });
      expect([(await doPonto()).resumidas, (await doPonto()).linhas.length]).toEqual([false, 2]);

      await irPara('2027-01-21', '00:01');
      expect(await volta(casa)).toEqual({ ...NADA, resumidos: 1 });
      expect(await doPonto()).toEqual({ resumidas: true, linhas: [expect.objectContaining({ c: helena, o: 'o mês inteiro', v: 'Sem horas extras, faltas nem atrasos' })] });
      expect([(await guardado(casa)).versao, await daTrilha(casa, 'ponto_resumido')]).toEqual([antes.versao + 1, [{ detalhe: {}, sozinho: true }]]);
      expect(await volta(casa)).toEqual(NADA);
      expect((await p.meses.porDentro(casa.paulo, DEZEMBRO)).trilha[0].frase).toBe('A comparação deste mês acabou: do ponto, o Regem guardou só o total de cada pessoa.');

      // O link novo leva a folha de novo, e o resumo continua o mesmo.
      const { mandado } = await naTela(casa);
      const { id, outro } = mandado!.pessoas.find((x) => x.nome === 'Paulo Siqueira')!;
      await envio.outroLink(casa.paulo, DEZEMBRO, { pessoaId: id, chave: '44444444-4444-4444-8444-444444444444', partes: outro!.partes });
      expect((await osArquivos(casa)).map((x) => [x.nome, x.tem])).toEqual(OS_ARQUIVOS_DA_FOLHA.map((nome) => [nome, true]));
      await irPara('2027-01-29', '00:01');
      expect([await volta(casa), (await doPonto()).resumidas]).toEqual([{ ...NADA, apagados: 1 }, true]);
    });

    it('a folha que só foi depois do dia 20 tem o mesmo fim, quando o link dela vence', async () => {
      const { casa } = await cena([['Rita Moraes', 'fiscal']]);
      await irPara('2027-01-22', '08:00');
      expect(await volta(casa)).toEqual(NADA);
      const { id } = await casa.recebe('Paulo Siqueira', 'folha');
      expect((await naTela(casa)).mandado!.faltaMandar).toMatchObject([{ id, partes: FOLHA }]);
      await envio.outroLink(casa.paulo, DEZEMBRO, { pessoaId: id, chave: '77777777-7777-4777-8777-777777777777', partes: FOLHA, pin: PIN });
      const doPonto = async () => (await lerRetratos(p.db, casa.t, (await guardado(casa)).id, ['ponto']))[0].linhas!.resumidas;
      await irPara('2027-01-29', '23:59');
      expect([await volta(casa), await doPonto()]).toEqual([{ ...NADA, cobrancas: 1 }, false]);
      await irPara('2027-01-30', '00:01');
      expect([await volta(casa), await doPonto()]).toEqual([{ ...NADA, apagados: 1, resumidos: 1 }, true]);
    });

    it('o que mudou e ainda não foi ao escritório segura o resumo por um mês; depois, a correção ainda sai, pelo total', async () => {
      const c = await cena();
      const { casa } = c;
      await sairAs(c, '2026-12-21', '23:00');
      await irPara('2027-01-20', '08:00');
      await volta(casa);
      await irPara('2027-01-21', '08:00');
      expect((await volta(casa)).resumidos).toBe(0);
      await irPara('2027-02-20', '08:00');
      expect((await volta(casa)).resumidos).toBe(0);
      await irPara('2027-02-21', '08:00');
      expect((await volta(casa)).resumidos).toBe(1);

      const deDezembro = async () => (await p.mes.ver(casa.paulo, null, { mes: DEZEMBRO })) as MesDoPresidente;
      const dia = await deDezembro();
      expect(dia.mudou.map((x) => x.oQue)).toEqual([A_SAIDA.oQue]);
      const tocar = async (chave: string, m: MesDoPresidente) => corrigir(c, { chave, versao: m.correcao!.versao, pin: PIN });
      await expect(tocar('55555555-5555-4555-8555-555555555555', dia)).rejects.toMatchObject(codigo('MUDOU'));
      const total = await deDezembro();
      expect(total.mudou).toEqual([expect.objectContaining({ oQue: 'Helena Castro, o mês inteiro', depois: '1 h extras e 1 h da noite' })]);
      expect((await tocar('66666666-6666-4666-8666-666666666666', total)).links).toHaveLength(1);
      expect((await deDezembro()).mudou).toEqual([]);
    });
  });

  it('o recado que ficou sai na volta seguinte, a qualquer hora', async () => {
    const casa = await p.novaEmpresa();
    const { email } = await casa.recebe('Rita Moraes', 'tudo');
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    correio.proximos.email.push(500);
    await mandarOMes(casa);
    expect(paraQuem()).toEqual([]);
    await irPara('2027-01-05', '03:00');
    expect(await volta(casa)).toEqual({ ...NADA, recados: 1 });
    expect([paraQuem(), doEmail({ id: '', email, whatsapp: '', endereco: '' }).endereco.length]).toEqual([[email], 32]);
  });

  it('um passo que falha não leva os outros; sem as tabelas, quem chamou é que sabe', async () => {
    const casa = await aMandar();
    const recados = jest.spyOn(p.recados, 'levarOsQueFicaram').mockRejectedValueOnce(Object.assign(new Error('x'), { code: '08006' }));
    expect(await volta(casa)).toEqual({ ...NADA, montados: 1, falhas: 1 });
    recados.mockRejectedValueOnce(Object.assign(new Error('x'), { code: '42P01' }));
    await expect(volta(casa)).rejects.toMatchObject({ code: '42P01' });
    recados.mockRestore();
  });
});
