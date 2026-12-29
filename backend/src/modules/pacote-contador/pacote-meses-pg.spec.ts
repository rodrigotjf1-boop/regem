import { randomUUID } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { abrirZip, abrirZipEmBytes } from '../../common/abrir-zip.teste-spec';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigo, PIN, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import type { Entrega } from './pacote-baixar.service';
import { as, bytesDe, DEZEMBRO, montarPacote, type CasaDoPacote } from './pacote-banco.teste-spec';
import { A_SAIDA, cenasDoPacote } from './pacote-cena.teste-spec';
import { VagasDeBaixar } from './pacote.vagas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS MESES MANDADOS, contra o Postgres: a lista, a gaveta de um mês, o que aconteceu com ele e o que se baixa antes e depois do envio. A história é a de verdade:
// quem manda, quem abre e quem confirma são os serviços do pacote.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(240_000);

const NOVEMBRO = '2026-11';
const FAIXA = { tom: 'info', titulo: 'Dezembro ainda não foi', texto: 'A folha fecha no governo em sexta, 15/01.', lista: [] };
const VAZIO = {
  mes: DEZEMBRO, titulo: 'Nenhum mês mandado por aqui', texto: 'O primeiro pacote é o de dezembro. O ponto que já foi pelo WhatsApp continua em Pessoas › Gerenciamento de ponto.',
};
const NENHUM = { todos: 0, a_mandar: 0, esperando: 0, recebido: 0, com_correcao: 0 };

comBanco('os meses mandados (Postgres)', () => {
  const p = montarPacote('pacote_meses');
  const { q, meses, envio, loja, mes, pagina, pessoas, correio } = p;
  const { naTela, mandarOMes, cena, sairAs, comparar, corrigida, abrir, doEmail, apagarAFolha } = cenasDoPacote(p);
  const logs: string[] = [];

  const lista = (casa: CasaDoPacote, situacao?: string) => meses.lista(casa.paulo, situacao ? { situacao } : {});
  const aLista = async (casa: CasaDoPacote, situacao?: string) => (await lista(casa, situacao)).meses.map((m) => [m.mes, m.situacao, m.rotulo, m.mudou]);
  /** Baixa e solta a vaga, como a porta faz quando a resposta acaba. */
  const baixar = async (casa: CasaDoPacote, oMes = DEZEMBRO): Promise<{ nome: string; bytes: Buffer }> => {
    const e: Entrega = await meses.tudo(casa.paulo, oMes);
    try {
      return { nome: e.baixa.nome, bytes: await bytesDe(e.baixa) };
    } finally {
      e.soltar();
    }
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
    correio.limpar();
    Object.assign(p.baixar, { vagas: new VagasDeBaixar() });
  });

  describe('a lista', () => {
    it('antes de alguém ser escolhido e antes do primeiro envio, diz por onde começar, e ler não grava nada', async () => {
      const casa = await p.novaEmpresa();
      expect(await lista(casa)).toEqual({ faixa: null, vazio: VAZIO, meses: [], contagens: NENHUM });
      await casa.recebe('Rita Moraes', 'fiscal');
      expect(await lista(casa)).toEqual({ faixa: FAIXA, vazio: VAZIO, meses: [], contagens: NENHUM });
      expect(await q('select 1 from pacote_mes where tenant_id = $1', [casa.t])).toEqual([]);

      // A leitura da manhã já passou por este mês: a faixa diz o que faltava e a hora.
      await casa.por('pacote_mes', { mes: DEZEMBRO, faltas: 4, montado_em: as('2027-01-01', '07:00'), lido_em: as('2027-01-04', '07:00'), lido_dia: '2027-01-04' });
      expect((await lista(casa)).faixa).toEqual({ ...FAIXA, texto: `Faltavam 4 coisas em segunda, 04/01, às 07:00. ${FAIXA.texto}` });
    });

    it('do primeiro envio em diante, um mês por linha, do mais novo ao mais antigo, com o recibo e o que mudou', async () => {
      const casa = await p.novaEmpresa();
      const [rita, paulo] = [{ ...(await casa.recebe('Rita Moraes', 'fiscal')), endereco: '' }, { ...(await casa.recebe('Paulo Siqueira', 'folha')), endereco: '' }];
      await casa.noBalcao(casa.centro, '2026-11-10', '12:00', 30, 'dinheiro');
      await casa.por('pacote_mes', { mes: NOVEMBRO });
      await mandarOMes(casa, NOVEMBRO);
      [rita.endereco, paulo.endereco] = [correio.enderecoPara(rita.email), correio.enderecoPara(paulo.email)];
      expect(await aLista(casa)).toEqual([[DEZEMBRO, 'a_mandar', 'A mandar', null], [NOVEMBRO, 'esperando', 'Faltam 2 confirmar', 'Nada']]);
      expect(await lista(casa)).toMatchObject({ faixa: FAIXA, vazio: null, contagens: { todos: 2, a_mandar: 1, esperando: 1, recebido: 0, com_correcao: 0 } });

      await pagina.recebi(paulo.endereco, (await abrir(paulo)).sessao);
      expect(await aLista(casa, 'esperando')).toEqual([[NOVEMBRO, 'esperando', 'Falta Rita confirmar', 'Nada']]);
      await pagina.recebi(rita.endereco, (await abrir(rita)).sessao);
      expect([await aLista(casa, 'recebido'), await aLista(casa, 'esperando')]).toEqual([[[NOVEMBRO, 'recebido', 'Os dois confirmaram', 'Nada']], []]);

      // Dezembro vai: não há mais mês por mandar.
      await mandarOMes(casa);
      expect((await lista(casa)).faixa).toBeNull();
      expect((await aLista(casa)).map((m) => m.slice(0, 3))).toEqual([[DEZEMBRO, 'esperando', 'Faltam 2 confirmar'], [NOVEMBRO, 'recebido', 'Os dois confirmaram']]);
    });

    it('o que mudou depois aparece por mandar e, mandado, vira correção', async () => {
      const c = await cena();
      const { casa, quem: [rita, paulo] } = c;
      for (const x of [rita, paulo]) await pagina.recebi(x.endereco, (await abrir(x)).sessao);
      await sairAs(c, '2026-12-22', '23:00');
      await comparar(c);
      expect(await aLista(casa)).toEqual([[DEZEMBRO, 'recebido', 'Os dois confirmaram', '1 linha por mandar']]);
      expect(await aLista(casa, 'com_correcao')).toEqual([]);
      correio.limpar();
      await corrigida(c);
      const comACorrecao = [[DEZEMBRO, 'esperando', 'Falta Paulo confirmar a correção', '1 correção, em segunda, 04/01']];
      expect([await aLista(casa), await aLista(casa, 'com_correcao')]).toEqual([comACorrecao, comACorrecao]);
      const novo = doEmail(paulo);
      await pagina.recebi(novo.endereco, (await abrir(novo)).sessao);
      expect(await aLista(casa)).toEqual([[DEZEMBRO, 'recebido', 'Os dois confirmaram', '1 correção, em segunda, 04/01']]);
    });

    it('só o presidente, só a empresa dele, e só um filtro que existe', async () => {
      const [{ casa }, vizinha] = [await cena(), await p.novaEmpresa()];
      const marina = await casa.pessoa('Marina', 'gerente', true);
      for (const porta of [() => meses.lista(marina, {}), () => meses.porDentro(marina, DEZEMBRO), () => meses.tudo(marina, DEZEMBRO)]) await expect(porta()).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      expect((await lista(vizinha)).meses).toEqual([]);
      for (const torta of [{ situacao: 'mandados' }, { situacao: null }, { mes: DEZEMBRO }]) await expect(meses.lista(casa.paulo, torta)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('a gaveta de um mês', () => {
    it('quem abriu, quem confirmou, a correção com o antes e o depois, e o que aconteceu', async () => {
      const c = await cena();
      const { casa, quem: [rita, paulo] } = c;
      const autor = 'Paulo'; // quem manda, na empresa de teste
      const daRita = await abrir(rita);
      await abrir(rita);
      await pagina.perguntar(rita.endereco, daRita.sessao, { chave: randomUUID(), texto: 'Falta a nota 1.204?' });
      const [pergunta] = (await naTela(casa)).perguntas;
      await loja.responder(casa.paulo, DEZEMBRO, pergunta.id, { versao: pergunta.versao, texto: 'Está na folha 2.' });
      const cobrar = (await naTela(casa)).mandado!.pessoas.find((x) => x.id === rita.id)!.cobrar!;
      await envio.cobrar(casa.paulo, DEZEMBRO, { chave: randomUUID(), pessoaId: rita.id, texto: cobrar.texto });
      // A cobrança saiu antes do recibo: aqui o relógio está parado, e as duas teriam a mesma hora.
      await q(`update pacote_recado set criado_em = criado_em - interval '1 minute' where tenant_id = $1 and tipo = 'cobranca'`, [casa.t]);
      await pagina.recebi(rita.endereco, daRita.sessao);
      correio.limpar();
      await corrigida(c);
      const novo = doEmail(paulo);
      await pagina.recebi(novo.endereco, (await abrir(novo)).sessao);

      const g = await meses.porDentro(casa.paulo, DEZEMBRO);
      expect(g).toMatchObject({ mes: DEZEMBRO, nome: 'Dezembro de 2026', sub: 'Mandado em segunda, 04/01, às 09:00', situacao: 'recebido', topo: { tom: 'ok', titulo: 'Os dois confirmaram', texto: 'E a correção também.' } });
      expect(g.quem).toEqual([
        {
          id: rita.id, nome: 'Rita Moraes', cuida: 'fiscal', naLista: true, recebeu: 'vendas do mês, bebida de revenda, contagem de 31/12 e vendido e não recebido', confirmou: true,
          frase: 'Abriu 2 vezes. Confirmou em segunda, 04/01, às 09:00.', dica: 'Rita confirmou depois de uma cobrança, em segunda, 04/01.',
        },
        {
          id: paulo.id, nome: 'Paulo Siqueira', cuida: 'folha', naLista: true, recebeu: 'ponto do mês, mudanças da equipe e jornada nova', confirmou: true,
          frase: 'Abriu 1 vez. Confirmou em segunda, 04/01, às 09:00.', dica: null,
        },
      ]);
      expect(g.correcoes).toEqual([{ numero: 1, em: expect.stringMatching(/^2027-01-04T/), linhas: [A_SAIDA], frase: 'Mandada em segunda, 04/01. Paulo confirmou em segunda, 04/01.' }]);
      expect(g.partes.map((x) => x.id)).toEqual(['vendas', 'bebida', 'estoque', 'areceber', 'ponto', 'equipe', 'jornada']);
      expect(g.copia).toEqual({ tem: true, semArquivo: null });
      expect(g.trilha.map((x) => x.frase)).toEqual([
        'Paulo Siqueira confirmou o pacote e a correção.', 'Paulo Siqueira abriu o link.', `${autor} mandou a correção 1 a Paulo Siqueira, com 1 linha.`,
        '1 linha mudou depois do envio: ponto do mês.', 'Rita Moraes confirmou o pacote.', `${autor} cobrou de Rita Moraes o recibo.`, `${autor} respondeu a pergunta de Rita Moraes.`,
        'Rita Moraes avisou que falta uma coisa.', 'Rita Moraes abriu o link pela 2ª vez.', 'Rita Moraes abriu o link.',
        expect.stringMatching(new RegExp(`^${autor} mandou o pacote a Rita Moraes e Paulo Siqueira: 7 partes, com \\d+ coisas? faltando\\.$`)),
      ]);
      expect(g.trilha.every((x) => /^2027-01-04T/.test(x.em))).toBe(true);
    });

    it('quem trocou de nome ou saiu da lista continua na prova', async () => {
      const { casa, quem: [rita, paulo] } = await cena();
      await pagina.recebi(paulo.endereco, (await abrir(paulo)).sessao);
      await q('update pacote_pessoa set nome = $2 where id = $1', [paulo.id, 'Paulo S. Lima']);
      await pessoas.remover(casa.paulo, rita.id, { versao: 0 });
      const g = await meses.porDentro(casa.paulo, DEZEMBRO);
      expect(g.quem.map((x) => [x.nome, x.naLista, x.frase])).toEqual([
        ['Rita Moraes', false, 'Saiu da lista sem abrir.'], ['Paulo S. Lima', true, 'Abriu 1 vez. Confirmou em segunda, 04/01, às 09:00.'],
      ]);
      expect([g.topo.titulo, g.trilha[0].frase]).toEqual(['Paulo confirmou', 'Paulo S. Lima confirmou o pacote.']);
    });

    it('o mês que não foi, o que não existe e o da outra empresa', async () => {
      const casa = await p.novaEmpresa();
      const { casa: vizinha } = await cena();
      await vizinha.por('pacote_mes', { mes: '2026-10', mandado_em: as('2026-11-03'), mandado_por_nome: 'Lia', chave: randomUUID() });
      await expect(meses.porDentro(casa.paulo, DEZEMBRO)).rejects.toMatchObject(codigo('AINDA_NAO_FOI'));
      for (const m of ['2026-10', '2027-01', 'dezembro', '']) await expect(meses.porDentro(casa.paulo, m)).rejects.toMatchObject(codigo('MES_NAO_ENCONTRADO'));
      for (const m of ['2026-10', 'dezembro']) await expect(meses.tudo(casa.paulo, m)).rejects.toMatchObject(codigo('MES_NAO_ENCONTRADO'));
    });
  });

  describe('baixar tudo', () => {
    let casa: CasaDoPacote;
    beforeAll(async () => {
      casa = await p.novaEmpresa();
      await p.semearDezembro(casa);
      await casa.recebe('Rita Moraes', 'fiscal');
      await casa.recebe('Paulo Siqueira', 'folha');
    });

    it('antes do envio, os arquivos do mês como ele está agora; depois, a cópia do que foi', async () => {
      const antes = await baixar(casa);
      expect(antes.nome).toBe('pacote-de-dezembro.zip');
      const nomes = Object.keys(abrirZip(antes.bytes));
      expect(nomes).toEqual(expect.arrayContaining(['vendas-de-dezembro.xlsx', 'centro/ponto-centro.pdf', 'norte/ponto-norte.pdf', 'centro/extrato-centro.ofx', 'relacao-das-notas.xlsx']));
      expect(await q('select 1 from pacote_mes where tenant_id = $1', [casa.t])).toEqual([]);

      await mandarOMes(casa);
      const foi = abrirZipEmBytes((await baixar(casa)).bytes);
      expect(Object.keys(foi).sort()).toEqual([...nomes].sort());
      // O que a loja muda depois não entra na cópia.
      await casa.noBalcao(casa.centro, '2026-12-30', '12:00', 999, 'dinheiro');
      const depois = abrirZipEmBytes((await baixar(casa)).bytes);
      expect(depois['vendas-de-dezembro.xlsx'].equals(foi['vendas-de-dezembro.xlsx'])).toBe(true);
    });

    it('apagado o que tem dado da equipe, a cópia sai sem ele e diz o que falta', async () => {
      await apagarAFolha(casa);
      const dentro = abrirZip((await baixar(casa)).bytes);
      const falta = 'Ponto do mês, mudanças da equipe e jornada nova: os arquivos se apagaram quando os links venceram.';
      expect(dentro['o-que-nao-esta-aqui.txt']).toBe(`${falta}\r\n`);
      expect(Object.keys(dentro).filter((n) => /ponto|horas|equipe|jornada/.test(n))).toEqual([]);
      expect(dentro).toHaveProperty(['vendas-de-dezembro.xlsx']);
      expect((await meses.porDentro(casa.paulo, DEZEMBRO)).copia).toEqual({ tem: true, semArquivo: falta });

      // Só a folha tinha ido: não sobra o que baixar, e a tela não oferece.
      const { casa: soFolha } = await cena([['Paulo Siqueira', 'folha']]);
      await apagarAFolha(soFolha);
      await expect(meses.tudo(soFolha.paulo, DEZEMBRO)).rejects.toMatchObject(codigo('ARQUIVO_APAGADO'));
      expect((await meses.porDentro(soFolha.paulo, DEZEMBRO)).copia.tem).toBe(false);
    });

    it('um por vez na empresa, contando a leitura; a falha devolve a vaga e não diz o motivo de dentro', async () => {
      const outra = await p.novaEmpresa();
      await outra.noBalcao(outra.centro, '2026-12-10', '12:00', 40, 'dinheiro');
      const primeira = await meses.tudo(outra.paulo, DEZEMBRO);
      const leituras = jest.spyOn(mes, 'aoVivo');
      await expect(meses.tudo(outra.paulo, DEZEMBRO)).rejects.toMatchObject(codigo('JA_BAIXANDO'));
      expect(leituras).not.toHaveBeenCalled();
      leituras.mockRestore();
      primeira.soltar();

      const falha = jest.spyOn(p.arquivos, 'tudo').mockRejectedValue(Object.assign(new Error('deu errado com R$ 40,00'), { code: 'XX000' }));
      logs.length = 0;
      await expect(meses.tudo(outra.paulo, DEZEMBRO)).rejects.toMatchObject({ status: 503, response: { code: 'NAO_BAIXOU' } });
      falha.mockRestore();
      expect(logs.join()).toMatch(/XX000/);
      expect(logs.join()).not.toMatch(/40,00/);
      expect(Object.keys(abrirZip((await baixar(outra)).bytes))).toContain('vendas-de-dezembro.xlsx');
    });
  });

  it('desligado, nenhuma destas portas lê o banco', async () => {
    const { casa } = await cena();
    delete process.env.PACOTE_DO_CONTADOR;
    const lido = jest.spyOn(p.db, 'execute');
    const u: AuthUser = casa.paulo;
    try {
      for (const porta of [() => meses.lista(u, {}), () => meses.porDentro(u, DEZEMBRO), () => meses.tudo(u, DEZEMBRO)]) await expect(porta()).rejects.toMatchObject(codigo('PACOTE_INDISPONIVEL'));
      expect(lido).not.toHaveBeenCalled();
    } finally {
      process.env.PACOTE_DO_CONTADOR = '1';
      lido.mockRestore();
    }
  });

  it('a gaveta não leva contato, endereço, código nem PIN', async () => {
    const { casa, quem: [rita] } = await cena();
    await abrir(rita);
    const g = semSorteio(await meses.porDentro(casa.paulo, DEZEMBRO));
    expect(g).not.toMatch(new RegExp(`contabilhorizonte|5521|${PIN}|${rita.endereco}|/k/`));
  });
});
