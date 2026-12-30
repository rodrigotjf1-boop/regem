import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigo, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { DEZEMBRO, HOJE, type CasaDoPacote } from './pacote-banco.teste-spec';
import { A_SAIDA, cenasDoPacote, OS_DOIS, type Cena } from './pacote-cena.teste-spec';
import { montarComAgenda } from './pacote-guias-banco.teste-spec';
import type { Pronto } from './pacote-na-conversa';
import { PacoteParaAvisarService, pontoVaiNoPacote } from './pacote-para-avisar.service';
import { PacotePeloMisterService } from './pacote-pelo-mister.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PACOTE NA CONVERSA COM O MISTER, contra o Postgres e com os serviços da tela: o que há para avisar de cada empresa, o que cada pergunta recebe e o que cada
// pedido faz depois do sim. O Mister em si, com a proposta e os botões, está na spec dele.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(240_000);

comBanco('o pacote pela conversa (Postgres)', () => {
  const p = montarComAgenda('pacote_mister');
  const { q, irPara, pagina, correio, loja } = p;
  const { cena, sairAs, comparar, abrir, daTrilha } = cenasDoPacote(p);
  const avisar = new PacoteParaAvisarService(p.db, p.mes, p.pessoas, p.recados, p.guias);
  const mister = new PacotePeloMisterService(p.db, p.mes, p.envio, p.correcao, p.loja, p.guias);
  const chave = () => randomUUID();
  const pronto = async (...x: Parameters<PacotePeloMisterService['preparar']>): Promise<Pronto> => {
    const r = await mister.preparar(...x);
    expect(r).not.toHaveProperty('erro');
    return r as Pronto;
  };

  /** Novembro já foi ao escritório: dezembro deixa de ser o primeiro envio da vida. */
  const jaMandou = (casa: CasaDoPacote) => casa.por('pacote_mes', { mes: '2026-11', montado_em: '2026-12-01T10:00:00Z', mandado_em: '2026-12-02T10:00:00Z', chave: randomUUID() });
  const aMandar = async (quem = OS_DOIS): Promise<CasaDoPacote> => {
    const casa = await p.novaEmpresa();
    for (const [nome, cuida] of quem) await casa.recebe(nome, cuida);
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    return casa;
  };

  beforeAll(async () => {
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation(() => undefined);
    await p.subir();
  });
  afterAll(async () => {
    await p.descer();
    jest.restoreAllMocks();
  });
  beforeEach(() => correio.limpar());
  afterEach(() => irPara(HOJE));

  describe('o que há para avisar antes do envio', () => {
    it('nada antes do primeiro dia de expediente; depois, o mês ao presidente e o que falta a cada gerente, sem valor', async () => {
      const casa = await aMandar();
      await casa.pessoa('Gabriel Prado', 'gerente', false);
      const helena = await casa.daEquipe('Helena Castro', casa.centro, 'Atendente');
      await casa.bateu(helena, casa.centro, '2026-12-21', [['16:00', 'entrada']]);
      expect([await avisar.antesDoEnvio(casa.t), (await avisar.versoes([casa.t])).size]).toEqual([[], 0]);
      await irPara('2027-01-01', '07:00');
      await p.dia.umaVolta(casa.t);
      expect(await avisar.antesDoEnvio(casa.t)).toEqual([]);
      await irPara('2027-01-04', '09:00');

      const [doMes, daLoja, ...resto] = await avisar.antesDoEnvio(casa.t);
      expect([doMes.tipo, doMes.passo, doMes.dados.primeiro, doMes.dados.completo, resto]).toEqual(['pacote_do_mes', 1, true, false, []]);
      expect(doMes.detalhe).toContain('O primeiro envio é na tela');
      expect(daLoja).toMatchObject({ tipo: 'pacote_da_loja', chave: `loja:${DEZEMBRO}:${casa.centro}`, lojaId: casa.centro, passo: 1, dados: { ponto: true } });
      expect(daLoja.detalhe).toContain('Helena');
      expect(JSON.stringify(daLoja)).not.toMatch(/R\$|Rita|Paulo|contabilhorizonte/);
      const antes = (await avisar.versoes([casa.t])).get(casa.t)!;

      // O presidente pede de novo na tela: a mesma loja recebe outra mensagem. Com o pedido desligado nos ajustes, o gerente não recebe nada.
      await loja.pedir(casa.paulo, DEZEMBRO, { chave: chave() });
      expect((await avisar.antesDoEnvio(casa.t))[1]).toMatchObject({ passo: 2, detalhe: expect.stringMatching(/^O presidente pediu\.\s/) });
      expect((await avisar.versoes([casa.t])).get(casa.t)!).toBeGreaterThan(antes);
      await p.ajustes.mudar(casa.paulo, { versao: 0, pedirGerencia: false });
      expect((await avisar.antesDoEnvio(casa.t)).map((a) => a.tipo)).toEqual(['pacote_do_mes']);
    });

    it('"me avise": a marca fica no mês, e a mensagem do que fechou é outra', async () => {
      const casa = await aMandar();
      await jaMandou(casa);
      await p.dia.umaVolta(casa.t);
      const quer = await pronto(casa.paulo, 'avisar', {});
      expect([quer.titulo, quer.linhas[1]]).toEqual(['Avisar você quando nada mais faltar em dezembro', 'Eu não mando sozinho: quando fechar, você decide.']);
      expect(await mister.fazer(casa.paulo, 'avisar', quer.ditado, chave())).toBe('Combinado. Quando nada mais faltar em dezembro, eu aviso aqui, e você decide se manda.');
      expect((await avisar.antesDoEnvio(casa.t))[0]).toMatchObject({ passo: 1, dados: { avisar: true, primeiro: false } });
      expect(await mister.preparar(casa.paulo, 'avisar', { mes: '2026-11' })).toEqual({ erro: 'Novembro já foi mandado.' });
      await expect(mister.fazer(casa.paulo, 'avisar', { mes: '2026-11' }, chave())).rejects.toMatchObject(codigo('NAO_HA_O_QUE_AVISAR'));
    });
  });

  describe('mandar com o PIN da página', () => {
    it('o primeiro envio da vida é só na tela, também para quem tentasse pular a pergunta', async () => {
      const casa = await aMandar();
      expect(await mister.preparar(casa.paulo, 'mandar', {})).toMatchObject({ erro: expect.stringContaining('O primeiro envio da empresa é na tela'), rota: '/financeiro?pacote=mes' });
      const { envio } = (await p.mes.ver(casa.paulo, null, {})) as any;
      await expect(p.envio.mandarAutorizado(casa.paulo, DEZEMBRO, { chave: chave(), versao: envio.versao })).rejects.toMatchObject(codigo('PRIMEIRO_ENVIO'));
      expect(correio.emails).toEqual([]);
    });

    it('mostra quem abre o quê, manda o que mostrou, e o mesmo toque de novo não manda outra vez', async () => {
      const casa = await aMandar();
      await jaMandou(casa);
      const quer = await pronto(casa.paulo, 'mandar', {});
      expect(quer.titulo).toBe('Mandar o pacote de dezembro à contabilidade');
      expect(quer.linhas[0]).toMatch(/^Rita Moraes abre: vendas do mês, /);
      expect(quer.linhas.join('\n')).not.toMatch(/contabilhorizonte|5521/);
      const k = chave();
      const frase = await mister.fazer(casa.paulo, 'mandar', quer.ditado, k);
      expect(frase).toMatch(/^Mandado\. ✅ Rita abre .*\. Paulo abre mudanças da equipe e jornada nova\. O link vale até /);
      expect(correio.emails).toHaveLength(2);
      expect(await mister.fazer(casa.paulo, 'mandar', quer.ditado, k)).toBe(frase);
      expect(correio.emails).toHaveLength(2);
      await expect(mister.fazer(casa.paulo, 'mandar', quer.ditado, chave())).rejects.toMatchObject(codigo('JA_MANDADO'));
      expect(await mister.preparar(casa.paulo, 'mandar', {})).toMatchObject({ erro: expect.stringMatching(/^Dezembro já foi mandado em /) });
    });

    it('o mês que andou entre a mensagem e o PIN não vai: nada sai sem a pessoa ter visto', async () => {
      const casa = await aMandar();
      await jaMandou(casa);
      const quer = await pronto(casa.paulo, 'mandar', {});
      await casa.noBalcao(casa.centro, '2026-12-11', '12:00', 10, 'dinheiro');
      await expect(mister.fazer(casa.paulo, 'mandar', quer.ditado, chave())).rejects.toMatchObject(codigo('MUDOU'));
      expect(correio.emails).toEqual([]);
    });

    it('o gerente não manda, não corrige, não responde e não cobra', async () => {
      const casa = await aMandar();
      const gabriel = await casa.pessoa('Gabriel Prado', 'gerente', true, { ver_valores: true });
      for (const f of ['mandar', 'corrigir', 'responder', 'cobrar', 'avisar'] as const) {
        await expect(mister.preparar(gabriel, f, {})).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
        await expect(mister.fazer(gabriel, f, { mes: DEZEMBRO }, chave())).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      }
    });
  });

  describe('depois do envio', () => {
    let c: Cena;
    beforeEach(async () => { c = await cena(); });

    it('a pergunta avisa, é respondida com o texto à vista e deixa de avisar', async () => {
      const { casa, quem: [, paulo] } = c;
      expect(await avisar.depoisDoEnvio(casa.t)).toEqual([]);
      const { sessao } = await abrir(paulo);
      await pagina.perguntar(paulo.endereco, sessao, { chave: chave(), texto: 'Faltou dizer quantas horas por semana a Paula faz.' });
      const [a, ...resto] = await avisar.depoisDoEnvio(casa.t);
      expect([a.tipo, a.titulo, a.detalhe, resto]).toEqual(['pacote_escritorio', 'Paulo, que cuida da folha, escreveu sobre o pacote de dezembro', '"Faltou dizer quantas horas por semana a Paula faz."', []]);

      expect(await mister.preparar(casa.paulo, 'responder', {})).toEqual({ erro: 'Falta o que responder. Paulo escreveu: "Faltou dizer quantas horas por semana a Paula faz."' });
      expect(await mister.preparar(casa.paulo, 'responder', { quem: 'Rita', texto: 'x' })).toEqual({ erro: 'Não há pergunta de Rita sem resposta. Quem escreveu: Paulo Siqueira.' });
      expect(await mister.preparar(casa.paulo, 'responder', { texto: 'A Paula está com dengue e volta dia 8.' })).toMatchObject({ erro: expect.stringContaining('só com as datas') });
      const quer = await pronto(casa.paulo, 'responder', { quem: 'o Paulo', texto: 'A Paula tem 44 horas, com duas folgas.' });
      expect(quer.linhas).toEqual(['Paulo escreveu: "Faltou dizer quantas horas por semana a Paula faz."', 'A resposta: "A Paula tem 44 horas, com duas folgas."']);
      expect(await mister.fazer(casa.paulo, 'responder', quer.ditado, chave())).toMatch(/^Respondido\. Paulo lê na página, até /);
      expect(await avisar.depoisDoEnvio(casa.t)).toEqual([]);
      expect(await mister.preparar(casa.paulo, 'responder', { texto: 'de novo' })).toEqual({ erro: 'O escritório não tem pergunta esperando resposta.' });
      // A que alguém já respondeu na tela não é trocada por cima.
      await expect(mister.fazer(casa.paulo, 'responder', { ...quer.ditado, texto: 'Outra coisa' } as any, chave())).rejects.toMatchObject(codigo('MUDOU'));
    });

    it('o que mudou avisa com a linha, e a correção vai com o antes e o depois', async () => {
      const { casa, quem: [rita, paulo] } = c;
      await sairAs(c, '2026-12-21', '23:00');
      expect(await mister.preparar(casa.paulo, 'corrigir', {})).toEqual({ erro: 'Nada mudou em dezembro depois do envio: não há correção para mandar.' });
      await comparar(c);
      const [a] = await avisar.depoisDoEnvio(casa.t);
      expect(a).toMatchObject({ chave: `mudou:${DEZEMBRO}:1`, titulo: 'Dezembro mudou depois que o pacote foi', detalhe: expect.stringContaining('A correção vai para Paulo, só com essa linha') });
      const quer = await pronto(casa.paulo, 'corrigir', {});
      expect(quer.linhas).toEqual([
        `• ${A_SAIDA.oQue}: era Saída às 22:00, ficou Saída às 23:00 (${A_SAIDA.efeito}).`, 'Vai para Paulo Siqueira.', 'Vai só o que mudou. O pacote do mês continua o mesmo.',
      ]);
      expect(await mister.fazer(casa.paulo, 'corrigir', quer.ditado, chave())).toBe('Correção mandada. Fica no mês de dezembro.');
      expect(correio.emails.map((e) => e.para)).toEqual([paulo.email]);
      expect([await avisar.depoisDoEnvio(casa.t), rita.id !== paulo.id]).toEqual([[], true]);
    });

    it('o recibo que não veio avisa no dia seguinte à última cobrança, e a cobrança a mais sai com o texto à vista', async () => {
      const { casa, quem: [rita, paulo] } = c;
      const deles = async () => (await avisar.depoisDoEnvio(casa.t)).filter((a) => a.de === 'recibo').map((a) => a.dados.pessoa);
      const { sessao } = await abrir(paulo);
      await pagina.recebi(paulo.endereco, sessao);
      for (const dia of ['2027-01-07', '2027-01-11']) {
        await irPara(dia, '10:00');
        await p.dia.umaVolta(casa.t);
        expect(await deles()).toEqual([]);
      }
      expect(await mister.preparar(casa.paulo, 'cobrar', {})).toEqual({ erro: 'A cobrança de hoje já foi.' });
      await irPara('2027-01-12', '10:00');
      expect(await deles()).toEqual([rita.id]);
      expect(await mister.preparar(casa.paulo, 'cobrar', { quem: 'Paulo' })).toEqual({ erro: 'Paulo já confirmou.' });
      const quer = await pronto(casa.paulo, 'cobrar', { pessoa: rita.id });
      expect(quer.titulo).toBe('Cobrar o recibo de Rita, por e-mail');
      correio.limpar();
      const k = chave();
      expect(await mister.fazer(casa.paulo, 'cobrar', quer.ditado, k)).toBe('Cobrança mandada a Rita.');
      expect(await mister.fazer(casa.paulo, 'cobrar', quer.ditado, k)).toBe('Cobrança mandada a Rita.');
      expect(correio.emails.map((e) => e.para)).toEqual([rita.email]);
      expect(correio.emails[0].texto).toContain(quer.linhas[0].slice(1, 40));
    });

    it('a guia avisa por onde se confere, e o contracheque, por onde se baixa; o conteúdo e o nome do arquivo não vão', async () => {
      const { casa, quem: [, paulo] } = c;
      const { sessao } = await abrir(paulo);
      const { pdfDeTeste } = await import('../vencimentos/leitor/papeis.teste-spec');
      const mandar = async (tipo: string, nome: string, ...linhas: string[]) => {
        await p.portaDaPagina.vezDeMandar(paulo.endereco, sessao);
        await p.portaDaPagina.mandarDeVolta(paulo.endereco, sessao, { tipo }, [{ originalname: nome, buffer: pdfDeTeste([linhas]) }]);
      };
      await mandar('guia', 'fgts-secreto.pdf', 'Guia do FGTS Digital', 'Valor 1.234,56');
      await mandar('contracheques', 'holerite-secreto.pdf', 'Recibo de pagamento de salário', 'Helena Castro');
      const L = await avisar.depoisDoEnvio(casa.t);
      expect(L.map((a) => [a.de, a.rota.split('=')[0]])).toEqual([['contracheques', '/financeiro?pacote'], ['guia', '/financeiro?chegou']]);
      expect(JSON.stringify(L)).not.toMatch(/secreto|1\.234|Helena/);
    });
  });

  describe('a pergunta do presidente e a do gerente', () => {
    it('o presidente vê a soma, quem recebe e o que cada um abriu, sem contato nenhum', async () => {
      const { casa, quem: [rita] } = await cena();
      await abrir(rita);
      const r = await mister.consultar(casa.paulo, null, { mes: null, parte: null });
      expect(r).toMatchObject({ ok: true, rota: '/financeiro?pacote=mes', dados: { mes: 'Dezembro de 2026', situacao: 'mandado', soma: { vendaDoMes: { reais: 40, vendas: 1 } } } });
      expect((r.dados.escritorio as any[]).map((x) => [x.nome, x.cuida, x.confirmou])).toEqual([['Rita Moraes', 'fiscal', 'ainda não confirmou'], ['Paulo Siqueira', 'folha', 'ainda não confirmou']]);
      expect(semSorteio(r)).not.toMatch(/@|5521|contabilhorizonte/);
      const parte = await mister.consultar(casa.paulo, null, { mes: null, parte: 'areceber' });
      expect(parte.dados).toMatchObject({ parte: 'Vendido e não recebido', secoes: expect.any(Array) });
      // O dinheiro da gaveta chega em reais: 1000 centavos lidos como "R$ 1.000,00" seriam outro valor.
      const vendas = await mister.consultar(casa.paulo, null, { mes: null, parte: 'vendas' });
      expect((vendas.dados.secoes as any[])[0].linhas.at(-1)).toEqual({ oQue: 'Total', reais: 40 });
      expect(JSON.stringify([parte, vendas])).not.toContain('centavos');
    });

    it('o gerente vê só as partes da loja dele: nada de valor, de quem recebe, de envio, de pergunta nem de guia', async () => {
      const c = await cena();
      const { casa, quem: [, paulo] } = c;
      const { sessao } = await abrir(paulo);
      await pagina.perguntar(paulo.endereco, sessao, { chave: chave(), texto: 'Pergunta sigilosa' });
      const gabriel = await casa.pessoa('Gabriel Prado', 'gerente', true, { ver_valores: true });
      const r = await mister.consultar(gabriel, casa.centro, { mes: null, parte: null });
      expect((r.dados.partes as any[]).map((x) => x.parte).sort()).toEqual(['Contagem de 31/12', 'Jornada nova', 'Mudanças da equipe', 'Ponto do mês']);
      expect(Object.keys(r.dados).sort()).toEqual(['mes', 'oQueEDaGerencia', 'partes', 'resumo', 'situacao']);
      expect(JSON.stringify(r)).not.toMatch(/R\$|reais|Rita|Siqueira|sigilosa|@/);
      await expect(mister.consultar(gabriel, casa.centro, { mes: null, parte: 'vendas' })).rejects.toMatchObject(codigo('PARTE_NAO_ENCONTRADA'));
    });
  });

  it('o ponto do mês vai no pacote com a parte ligada e alguém conferido que cuida da folha; sem um dos dois, não', async () => {
    const [semNinguem, soFiscal, daFolha] = [await p.novaEmpresa(), await aMandar([['Rita Moraes', 'fiscal']]), await aMandar()];
    const vai = async () => [...(await pontoVaiNoPacote(p.db, [semNinguem.t, soFiscal.t, daFolha.t]))];
    expect(await vai()).toEqual([daFolha.t]);
    await p.ajustes.mudar(daFolha.paulo, { versao: 0, ponto: false });
    expect(await vai()).toEqual([]);
    await p.ajustes.mudar(daFolha.paulo, { versao: 1, ponto: true });
    await q(`update pacote_pessoa set cuida = 'fiscal' where tenant_id = $1`, [daFolha.t]);
    expect(await vai()).toEqual([]);
    process.env.PACOTE_DO_CONTADOR = '0';
    try {
      await q(`update pacote_pessoa set cuida = 'tudo' where tenant_id = $1`, [daFolha.t]);
      expect([await vai(), (await avisar.versoes([daFolha.t])).size]).toEqual([[], 0]);
    } finally {
      process.env.PACOTE_DO_CONTADOR = '1';
    }
    expect(await vai()).toEqual([daFolha.t]);
    expect(await daTrilha(daFolha, 'mandado')).toEqual([]);
  });
});
