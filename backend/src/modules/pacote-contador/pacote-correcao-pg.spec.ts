import { randomUUID } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { folhasDaPlanilha } from '../../common/abrir-zip.teste-spec';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigo, PIN, PIN_ERRADO, recusou, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import { as, DEZEMBRO, montarPacote, type CasaDoPacote } from './pacote-banco.teste-spec';
import type { MesDoGerente, MesDoPresidente } from './pacote-mes.service';
import type { Aberta } from './pacote-pagina.service';
import { abrirArquivo, gravarLinhas, lerMes, lerRetratos } from './pacote.guardado';
import type { Cuida } from './pacote.partes';
import { resumidas } from './pacote.retrato';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE MUDOU DEPOIS DO ENVIO, contra o Postgres: a comparação que a rotina faz de manhã, a correção que o presidente manda com o PIN, a página de quem a recebe
// e os arquivos da equipe que já se apagaram. O ponto muda no banco, como a loja o corrige; só o Resend, o WhatsApp e a Secullum são de mentira.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(240_000);

type Pessoa = { id: string; email: string; whatsapp: string; endereco: string };
type Cena = { casa: CasaDoPacote; helena: string; quem: Pessoa[] };
const FOLHA = ['ponto', 'equipe', 'jornada'];
/** Ninguém entrou nem saiu em dezembro: a parte da equipe vai sem arquivo. */
const OS_ARQUIVOS = ['horas-e-faltas.xlsx', 'jornada-nova.xlsx', 'ponto-centro.pdf'];
const OS_DOIS: [string, Cuida][] = [['Rita Moraes', 'fiscal'], ['Paulo Siqueira', 'folha']];
const A_SAIDA = { oQue: 'Helena Castro, segunda, 21/12', antes: 'Saída às 22:00', depois: 'Saída às 23:00', efeito: '1 hora extra a mais, no horário da noite' };

comBanco('a correção do que mudou depois do envio (Postgres)', () => {
  const p = montarPacote('pacote_correcao');
  const { q, mes, envio, correcao, comparacao, pagina, correio } = p;
  const logs: string[] = [];

  const naTela = async (casa: CasaDoPacote): Promise<MesDoPresidente> => (await mes.ver(casa.paulo, null, {})) as MesDoPresidente;
  const um = async (texto: string, ...params: unknown[]): Promise<any> => (await q(texto, params))[0];
  const naVez = (casa: CasaDoPacote) => (c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pacote:${casa.t}`]);
  const guardado = async (casa: CasaDoPacote) => (await lerMes(p.db, casa.t, DEZEMBRO))!;

  /** Dezembro já foi ao escritório: a Helena bateu em dois dias, e o balcão vendeu uma vez. */
  const cena = async (quem = OS_DOIS, antes?: (c: { casa: CasaDoPacote; helena: string }) => Promise<unknown>): Promise<Cena> => {
    const casa = await p.novaEmpresa();
    const L: Pessoa[] = [];
    for (const [nome, cuida] of quem) L.push({ ...(await casa.recebe(nome, cuida)), endereco: '' });
    const tarde = await casa.por('turno', { unidade_id: casa.centro, nome: 'Tarde', hora_inicio: '16:00', hora_fim: '22:00' });
    const helena = await casa.daEquipe('Helena Castro', casa.centro, 'Atendente');
    for (const dia of ['2026-12-21', '2026-12-22']) {
      await casa.naEscala(helena, casa.centro, tarde, dia);
      await casa.bateu(helena, casa.centro, dia, [['16:00', 'entrada'], ['22:00', 'saida']]);
    }
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    await antes?.({ casa, helena });
    const { envio: previsto } = await naTela(casa);
    await envio.mandar(casa.paulo, DEZEMBRO, { chave: randomUUID(), versao: previsto!.versao, pin: PIN, confirmacao: previsto!.digite });
    for (const x of L) x.endereco = correio.enderecoPara(x.email);
    correio.limpar();
    return { casa, helena, quem: L };
  };

  /** A loja arruma a hora de uma saída. */
  const sairAs = ({ helena }: Pick<Cena, 'helena'>, dia: string, hora: string) =>
    q(`update ponto_marcacao set marcado_em = $4 where colaborador_id = $1 and tipo = 'saida' and marcado_em between $2 and $3`, [helena, as(dia, '00:00'), as(dia, '23:59'), as(dia, hora)]);
  /** O que a rotina da manhã faz com o mês que já foi. */
  const comparar = async ({ casa }: Cena): Promise<void> => {
    expect(await comparacao.gravar(casa.t, await comparacao.comparar(casa.t, await guardado(casa)))).toBe(true);
  };
  const corrigir = ({ casa }: Cena, corpo: unknown, u: AuthUser = casa.paulo) => correcao.mandar(u, DEZEMBRO, corpo);
  /** O que a tela manda: a marca do que ela mostrou e o PIN. */
  const toque = async ({ casa }: Cena, x: Record<string, unknown> = {}) => ({ chave: randomUUID(), versao: (await naTela(casa)).correcao!.versao, pin: PIN, ...x });
  /** Muda uma saída, compara e manda. */
  const corrigida = async (c: Cena, dia = '2026-12-21', hora = '23:00') => {
    await sairAs(c, dia, hora);
    await comparar(c);
    return corrigir(c, await toque(c));
  };

  const abrir = async (x: Pessoa): Promise<Aberta> => {
    await pagina.codigo(x.endereco);
    return pagina.abrir(x.endereco, { codigo: correio.codigoPara(x.whatsapp) });
  };
  /** A pessoa, com o endereço que acabou de chegar no e-mail. */
  const doEmail = (x: Pessoa): Pessoa => ({ ...x, endereco: correio.enderecoPara(x.email) });
  const links = (casa: CasaDoPacote, x: Pick<Pessoa, 'id'>): Promise<any[]> =>
    q('select tipo, partes, parado_porque as parado from pacote_envio where tenant_id = $1 and pessoa_id = $2 order by criado_em, id', [casa.t, x.id]);
  const correcoes = async (casa: CasaDoPacote): Promise<number> => (await q('select 1 from pacote_correcao where tenant_id = $1', [casa.t])).length;
  const daTrilha = async (casa: CasaDoPacote, acao: string): Promise<any[]> =>
    q('select detalhe, por_id is null as sozinho from pacote_evento where tenant_id = $1 and acao = $2 order by ordem', [casa.t, acao]);
  const osArquivos = (casa: CasaDoPacote): Promise<any[]> => q('select id::text as id, nome, sha256, feito_em from pacote_arquivo where tenant_id = $1 order by id', [casa.t]);
  /** O que a rotina faz com o que tem dado da equipe, quando os links vencem. */
  const apagarAFolha = (casa: CasaDoPacote) => q('update pacote_arquivo set conteudo = null, apagado_em = clock_timestamp() where tenant_id = $1 and pessoal', [casa.t]);

  beforeAll(async () => {
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((...a: unknown[]) => void logs.push(JSON.stringify(a)));
    await p.subir();
  });
  afterAll(async () => {
    await p.descer();
    jest.restoreAllMocks();
  });
  beforeEach(() => correio.limpar());
  afterEach(() => { p.secullum.mes = null; });

  describe('a comparação', () => {
    it('o que mudou vira "Mudou depois", com o antes e o depois, e o escritório não vê nada antes do PIN', async () => {
      const c = await cena();
      const { casa, quem: [, paulo] } = c;
      const { sessao, pagina: comoFoi } = await abrir(paulo);
      await sairAs(c, '2026-12-21', '23:00');
      const antes = await naTela(casa);
      expect([antes.mudou, antes.correcao, antes.partes.find((x) => x.id === 'ponto')!.situacao]).toEqual([[], null, 'mandada']);

      await comparar(c);
      const m = await naTela(casa);
      expect(m.mudou).toEqual([{ parte: 'ponto', ...A_SAIDA, em: expect.any(String) }]);
      expect(m.faixas[0]).toEqual({ tom: 'aviso', titulo: 'O ponto mudou depois do envio', texto: `${A_SAIDA.oQue}: ${A_SAIDA.efeito}. Vai só essa linha.`, lista: [] });
      expect(m.correcao).toEqual({ para: [{ id: paulo.id, nome: 'Paulo Siqueira', cuida: 'folha', novas: null }], versao: expect.stringMatching(/^[0-9a-f]{32}$/) });
      expect(m.partes.filter((x) => x.situacao === 'mudou').map((x) => [x.id, x.porque])).toEqual([['ponto', A_SAIDA.oQue]]);
      const gaveta = await mes.parte(casa.paulo, null, DEZEMBRO, 'ponto');
      expect([gaveta.situacao, gaveta.mudou]).toEqual(['mudou', m.mudou]);

      // Nada entra calado no que já foi: a página é a do dia do envio, e nenhum e-mail saiu.
      expect(await pagina.ver(paulo.endereco, sessao)).toEqual({ tipo: 'mes', estado: 'aberta', pagina: comoFoi });
      expect([correio.emails, JSON.stringify(comoFoi).includes('23:00')]).toEqual([[], false]);

      // A do dia seguinte acha o mesmo, e não conta de novo.
      const vista = await q('select id, vista_em from pacote_mudanca where tenant_id = $1', [casa.t]);
      await comparar(c);
      expect([await q('select id, vista_em from pacote_mudanca where tenant_id = $1', [casa.t]), await daTrilha(casa, 'mudou')]).toEqual([vista, [{ detalhe: { linhas: 1, partes: ['ponto'] }, sozinho: true }]]);
      // Mudou de novo: a linha continua uma só, com a hora de agora. Voltou a ser como foi: sai.
      await sairAs(c, '2026-12-21', '23:30');
      await comparar(c);
      expect((await naTela(casa)).mudou.map((x) => [x.depois, x.em > new Date(vista[0].vista_em).toISOString()])).toEqual([['Saída às 23:30', true]]);
      await sairAs(c, '2026-12-21', '22:00');
      await comparar(c);
      const [voltou, linhas] = [await naTela(casa), await q('select 1 from pacote_mudanca where tenant_id = $1', [casa.t])];
      expect([voltou.mudou, voltou.correcao, voltou.partes.find((x) => x.id === 'ponto')!.situacao, linhas]).toEqual([[], null, 'mandada', []]);
    });

    it('o mês que andou enquanto ela lia não recebe o que ela leu', async () => {
      const c = await cena();
      await sairAs(c, '2026-12-21', '23:00');
      const lido = await comparacao.comparar(c.casa.t, await guardado(c.casa));
      await corrigida(c);
      expect([await comparacao.gravar(c.casa.t, lido), (await naTela(c.casa)).mudou]).toEqual([false, []]);
    });

    it('a parte que não foi a ninguém não tem com o que comparar', async () => {
      const c = await cena([['Rita Moraes', 'fiscal']]);
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      expect((await naTela(c.casa)).mudou).toEqual([]);
    });
  });

  describe('a correção', () => {
    it('vai só a quem tinha a parte: o link antigo para, a página mostra a linha e pede o recibo dela', async () => {
      const c = await cena();
      const { casa, quem: [rita, paulo] } = c;
      const velho = await abrir(paulo);
      await pagina.recebi(paulo.endereco, velho.sessao);
      const arquivos = await osArquivos(casa);
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      const corpo = await toque(c);
      await expect(corrigir(c, { ...corpo, pin: PIN_ERRADO })).rejects.toMatchObject(codigo('PIN_ERRADO', { restam: 4 }));
      expect([correio.emails, await correcoes(casa), (await links(casa, paulo)).length]).toEqual([[], 0, 1]);

      expect(await corrigir(c, corpo)).toEqual({ mes: DEZEMBRO, frase: 'Correção mandada. Fica no mês de dezembro.', links: [{ pessoaId: paulo.id, nome: 'Paulo Siqueira', recado: null }] });
      expect(correio.emails.map((e) => [e.para, e.assunto])).toEqual([[paulo.email, 'Correção do pacote de dezembro de Rede de Teste']]);
      expect(correio.doEmail(paulo.email).texto).toContain('1 linha mudou depois do envio de dezembro. A página mostra o antes e o depois, e o resto está como você recebeu.');
      expect(correio.doEmail(paulo.email).texto).not.toMatch(/Helena|23:00/);
      expect([await links(casa, paulo), (await links(casa, rita)).length]).toEqual([[{ tipo: 'mes', partes: FOLHA, parado: 'outro' }, { tipo: 'correcao', partes: FOLHA, parado: null }], 1]);
      expect(await pagina.ver(paulo.endereco, velho.sessao)).toMatchObject({ estado: 'trocado' });

      const novo = doEmail(paulo);
      const { sessao, pagina: comACorrecao } = await abrir(novo);
      expect(comACorrecao.correcoes).toEqual([{ numero: 1, em: expect.any(String), confirmouEm: null, linhas: [A_SAIDA] }]);
      expect([comACorrecao.recibo.rotulo, comACorrecao.arquivos]).toEqual(['Recebi a correção', velho.pagina.arquivos]);
      // A correção é a tabela: o pacote continua o do dia do envio, com os mesmos arquivos.
      expect(await osArquivos(casa)).toEqual(arquivos);
      expect((await naTela(casa)).mandado!.pessoas.map((x) => x.espera)).toEqual(['mes', 'correcao']);
      expect((await pagina.recebi(novo.endereco, sessao)).pagina.recibo.rotulo).toBeNull();

      const depois = await naTela(casa);
      expect([depois.mudou, depois.correcao, depois.partes.find((x) => x.id === 'ponto')!.situacao, depois.mandado!.pessoas.map((x) => x.espera)]).toEqual([[], null, 'recebida', ['mes', null]]);
      await comparar(c);
      expect((await naTela(casa)).mudou).toEqual([]);
      // Quem não tem a parte não recebe nada, nem fica sabendo.
      const { pagina: daRita } = await abrir(rita);
      expect([daRita.correcoes, daRita.faixas.length, JSON.stringify(daRita)]).toEqual([[], 1, expect.not.stringMatching(/Helena|correção/)]);
      expect([p.auditou(casa.t, 'pacote_contador_correcao').map((a) => a.detalhe), await daTrilha(casa, 'correcao')]).toEqual([
        [{ mes: DEZEMBRO }], [{ detalhe: { numero: 1, linhas: 1, pessoas: ['Paulo Siqueira'] }, sozinho: false }],
      ]);
    });

    it('a segunda leva só o que mudou desde a primeira, e a página mostra as duas', async () => {
      const c = await cena();
      const { casa, quem: [, paulo] } = c;
      await corrigida(c);
      await corrigida(c, '2026-12-22', '21:00');
      const { pagina: x } = await abrir(doEmail(paulo));
      expect(x.correcoes.map((y) => [y.numero, y.linhas.map((l) => [l.oQue, l.antes, l.depois])])).toEqual([
        [1, [[A_SAIDA.oQue, 'Saída às 22:00', 'Saída às 23:00']]], [2, [['Helena Castro, terça, 22/12', 'Saída às 22:00', 'Saída às 21:00']]],
      ]);
      // Quem ainda não confirmou o mês confirma tudo com um toque.
      expect(x.recibo.rotulo).toBe('Recebi');
      expect((await links(casa, paulo)).map((y) => y.parado)).toEqual(['outro', 'outro', null]);
      // A linha que muda de novo conta a partir do que o escritório tem agora.
      await sairAs(c, '2026-12-21', '22:30');
      await comparar(c);
      expect((await naTela(casa)).mudou.map((y) => [y.antes, y.depois, y.efeito])).toEqual([['Saída às 23:00', 'Saída às 22:30', '30 min extras a menos, no horário da noite']]);
    });

    it('o mesmo toque duas vezes, e dois juntos, mandam uma; a chave de um toque não serve a outra coisa', async () => {
      const c = await cena();
      const { casa, quem: [, paulo] } = c;
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      const corpo = await toque(c);
      const doMes = await um('select chave::text as chave from pacote_mes where tenant_id = $1', casa.t);
      await expect(corrigir(c, { ...corpo, chave: doMes.chave })).rejects.toMatchObject(codigo('CHAVE_USADA'));

      const [a, b] = await p.cruzar(naVez(casa), [() => corrigir(c, corpo), () => corrigir(c, corpo)]);
      expect([a.status, b]).toEqual(['fulfilled', a]);
      expect(await corrigir(c, corpo)).toEqual((a as PromiseFulfilledResult<unknown>).value);
      expect([await correcoes(casa), correio.emails.length, p.auditou(casa.t, 'pacote_contador_correcao').length]).toEqual([1, 1, 1]);
      const { outro: link } = (await naTela(casa)).mandado!.pessoas.find((x) => x.id === paulo.id)!;
      await expect(envio.outroLink(casa.paulo, DEZEMBRO, { chave: corpo.chave, pessoaId: paulo.id, partes: link!.partes })).rejects.toMatchObject(codigo('CHAVE_USADA'));
      // E a do "mandar outro" não manda correção.
      const chave = randomUUID();
      await envio.outroLink(casa.paulo, DEZEMBRO, { chave, pessoaId: paulo.id, partes: link!.partes });
      await expect(corrigir(c, { ...corpo, chave })).rejects.toMatchObject(codigo('CHAVE_USADA'));

      // Duas pessoas ao mesmo tempo, cada uma com o seu toque: vai a primeira, e a outra vê que não há mais o que mandar.
      await sairAs(c, '2026-12-22', '23:00');
      await comparar(c);
      const [um1, um2] = [await toque(c), await toque(c)];
      expect((await p.cruzar(naVez(casa), [() => corrigir(c, um1), () => corrigir(c, um2)])).map(recusou).sort()).toEqual(['MUDOU', 'passou']);
      expect(await correcoes(casa)).toBe(2);
    });

    it('o que a tela mostrou não é mais o que mudou: ela mostra o de agora, e o PIN nem é conferido', async () => {
      const c = await cena();
      const { casa } = c;
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      const velho = await toque(c, { pin: PIN_ERRADO });
      await sairAs(c, '2026-12-22', '22:40');
      const mudou = await corrigir(c, velho).then(() => null, (e: any) => e.response);
      expect([mudou.code, mudou.details.agora.mudou.map((x: any) => x.depois)]).toEqual(['MUDOU', ['Saída às 23:00', 'Saída às 22:40']]);
      expect((await naTela(casa)).mudou).toHaveLength(2);

      for (const dia of ['2026-12-21', '2026-12-22']) await sairAs(c, dia, '22:00');
      const voltou = await corrigir(c, { ...velho, versao: mudou.details.agora.correcao.versao }).then(() => null, (e: any) => e.response);
      expect([voltou.code, voltou.message, voltou.details.agora.mudou, voltou.details.agora.correcao]).toEqual(['NADA_MUDOU', 'O que tinha mudado voltou a ser como foi. Não há correção para mandar.', [], null]);
      expect([await correcoes(casa), correio.emails, await q(`select erros from pacote_pin where tenant_id = $1 and alvo = 'correcao'`, [casa.t])]).toEqual([0, [], []]);
    });

    it('sem quem receba, nada sai; escolhida a pessoa, ela recebe a correção com o resto do que já foi ao escritório', async () => {
      const c = await cena();
      const { casa, quem: [rita, paulo] } = c;
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      await p.pessoas.remover(casa.paulo, paulo.id, { versao: 0 });
      expect((await naTela(casa)).correcao!.para).toEqual([]);
      const semNinguem = await corrigir(c, await toque(c, { pin: PIN_ERRADO })).then(() => null, (e: any) => e.response);
      expect([semNinguem.code, semNinguem.message]).toEqual(['SEM_QUEM_RECEBA', 'Falta quem receba ponto do mês no escritório, com o contato conferido. Escolha a pessoa, e a correção vai para ela.']);

      const ivo: Pessoa = { ...(await casa.recebe('Ivo Braga', 'folha')), endereco: '' };
      correio.limpar();
      expect((await naTela(casa)).correcao!.para).toEqual([{ id: ivo.id, nome: 'Ivo Braga', cuida: 'folha', novas: 'ponto do mês, mudanças da equipe e jornada nova' }]);
      expect((await corrigir(c, await toque(c))).links.map((x) => x.nome)).toEqual(['Ivo Braga']);
      expect([(await links(casa, ivo)).map((x) => [x.tipo, x.partes]), (await links(casa, rita)).length, correio.emails.length]).toEqual([[['mes', FOLHA]], 1, 1]);
      const { pagina: x } = await abrir(doEmail(ivo));
      expect([x.correcoes.map((y) => y.linhas), x.recibo.rotulo, x.arquivos.map((a) => a.nome).sort()]).toEqual([[[A_SAIDA]], 'Recebi', OS_ARQUIVOS]);
    });

    it('o contato que mudou, e a lista que mudou no meio do caminho, não recebem o que a tela não mostrou', async () => {
      const c = await cena();
      const { casa, quem: [, paulo] } = c;
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      const corpo = await toque(c);
      const trocou = async (x: any) => {
        await naVez(casa)(x);
        await x.query(`update pacote_pessoa set email = 'outro@contabilhorizonte.exemplo', versao = versao + 1 where id = $1`, [paulo.id]);
      };
      const [r] = await p.cruzar(trocou, [() => corrigir(c, corpo)]);
      expect([recusou(r), await correcoes(casa), correio.emails]).toEqual(['MUDOU', 0, []]);
      // A tela de antes da troca também não serve mais.
      await expect(corrigir(c, corpo)).rejects.toMatchObject(codigo('MUDOU'));
      expect((await corrigir(c, await toque(c))).links).toHaveLength(1);
      expect(correio.emails.map((e) => e.para)).toEqual(['outro@contabilhorizonte.exemplo']);
    });

    it('a parte que ficou sem de onde sair espera, com o que já se sabia dela, e o resto vai', async () => {
      const c = await cena();
      const { casa, quem: [rita, paulo] } = c;
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      // Sem batida nenhuma, o ponto não sai do Regem: não se sabe se mudou.
      const batidas = await q('delete from ponto_marcacao where colaborador_id = $1 returning unidade_id, nsr, tipo, marcado_em, origem', [c.helena]);
      await comparar(c);
      expect((await naTela(casa)).mudou.map((x) => x.depois)).toEqual(['Saída às 23:00']);
      const espera = await corrigir(c, await toque(c, { pin: PIN_ERRADO })).then(() => null, (e: any) => e.response);
      expect([espera.code, espera.message]).toEqual(['SEM_LEITURA', 'Ponto do mês: ninguém bateu o ponto no Regem em dezembro. A correção fica guardada até dar para conferir de novo.']);

      await q(`update comanda set total = 45 where tenant_id = $1`, [casa.t]);
      await comparar(c);
      expect([(await naTela(casa)).correcao!.para.map((x) => x.nome), correio.emails]).toEqual([['Rita Moraes', 'Paulo Siqueira'], []]);
      const r = await corrigir(c, await toque(c));
      expect(r).toEqual({ mes: DEZEMBRO, frase: 'Correção mandada. Fica no mês de dezembro. Ficou por mandar: ponto do mês.', links: [{ pessoaId: rita.id, nome: 'Rita Moraes', recado: null }] });
      expect([(await links(casa, paulo)).length, (await naTela(casa)).mudou.map((x) => x.parte)]).toEqual([1, ['ponto']]);

      for (const b of batidas) await casa.por('ponto_marcacao', { ...b, marcado_em: new Date(b.marcado_em).toISOString(), colaborador_id: c.helena });
      expect((await corrigir(c, await toque(c))).links.map((x) => x.nome)).toEqual(['Paulo Siqueira']);
      expect(await correcoes(casa)).toBe(2);
    });
  });

  describe('os arquivos da equipe que já se apagaram', () => {
    const outroAoPaulo = async ({ casa, quem }: Cena) => {
      const paulo = quem.at(-1)!;
      const { outro } = (await naTela(casa)).mandado!.pessoas.find((x) => x.id === paulo.id)!;
      return envio.outroLink(casa.paulo, DEZEMBRO, { chave: randomUUID(), pessoaId: paulo.id, partes: outro!.partes });
    };
    const daEquipe = async (casa: CasaDoPacote) => (await osArquivos(casa)).filter((a) => /ponto|horas|jornada|equipe/.test(a.nome));
    const horas = async (casa: CasaDoPacote): Promise<string> => {
      const { id } = await um(`select id::text as id from pacote_arquivo where tenant_id = $1 and nome = 'horas-e-faltas.xlsx'`, casa.t);
      return JSON.stringify(folhasDaPlanilha((await abrirArquivo(p.db, casa.t, id))!));
    };

    it('sem nada mudado, "mandar outro" os faz de novo, e a página diz de quando eles são', async () => {
      const c = await cena();
      const { casa, quem: [, paulo] } = c;
      const [antes, comoEra] = [await daEquipe(casa), await horas(casa)];
      await apagarAFolha(casa);
      expect((await outroAoPaulo(c)).frase).toBe('Link novo mandado a Paulo. O anterior não abre mais.');
      const [depois, { pagina: x }] = [await daEquipe(casa), await abrir(doEmail(paulo))];
      expect([depois.map((a) => a.nome).sort(), depois.some((a) => antes.some((b) => b.id === a.id)), await horas(casa)]).toEqual([antes.map((a) => a.nome).sort(), false, comoEra]);
      expect([x.arquivos.length, x.arquivos.every((a) => a.refeitoEm !== null), x.partes.flatMap((y) => y.faltas), x.correcoes]).toEqual([3, true, [], []]);
    });

    it('com diferença, ele recusa e mostra o que mudou; a correção é que os faz de novo, com ela dentro', async () => {
      const c = await cena();
      const { casa, quem: [, paulo] } = c;
      await apagarAFolha(casa);
      await sairAs(c, '2026-12-21', '23:00');
      const r = await outroAoPaulo(c).then(() => null, (e: any) => e.response);
      expect([r.code, r.message, r.details.agora.mudou.map((x: any) => x.depois)]).toEqual([
        'MUDOU_DEPOIS', 'O ponto mudou depois do envio. Mande a correção antes, com o antes e o depois.', ['Saída às 23:00'],
      ]);
      expect([(await links(casa, paulo)).length, correio.emails, (await naTela(casa)).mudou.length]).toEqual([1, [], 1]);

      await corrigir(c, await toque(c));
      const { pagina: x } = await abrir(doEmail(paulo));
      expect([x.arquivos.map((a) => a.nome).sort(), x.correcoes[0].linhas]).toEqual([OS_ARQUIVOS, [A_SAIDA]]);
      expect(await horas(casa)).toContain('["Helena Castro","","","Loja Centro","1:00","1:00",');
      expect((await outroAoPaulo(c)).links).toHaveLength(1);
    });

    it('a rotina que apaga no meio do caminho faz a tela mostrar o de agora, em vez de um link sem os arquivos', async () => {
      const c = await cena();
      const { casa, quem: [, paulo] } = c;
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      const corpo = await toque(c);
      const apagou = async (x: any) => {
        await naVez(casa)(x);
        await x.query('update pacote_arquivo set conteudo = null, apagado_em = clock_timestamp() where tenant_id = $1 and pessoal', [casa.t]);
      };
      const [r] = await p.cruzar(apagou, [() => corrigir(c, corpo)]);
      expect([recusou(r), (await links(casa, paulo)).length]).toEqual(['MUDOU', 1]);
      await corrigir(c, corpo);
      expect((await abrir(doEmail(paulo))).pagina.arquivos).toHaveLength(3);
    });

    it('com a leitura da Secullum pela metade, nada vira mudança, e o arquivo que não dá para fazer inteiro é dito', async () => {
      const dia = (data: string, x: object) => ({ data, escala: { inicio: '16:00', fim: '22:00' }, ...x });
      const lido = (data: string) => dia(data, {
        situacao: 'lido', batidas: [['entrada', '16:00'], ['saida', '22:00']].map(([tipo, hora]) => ({ tipo, instante: `${data}T${hora}:00-03:00` })), horas: { normais: 360, noturnas: 0, extras: 0 },
      });
      const responder = (helena: string, centro: string, dias: object[]) => {
        const dela = { colaboradorId: helena, nome: 'Helena Castro', unidadeId: centro, situacao: 'ligado', horas: { normais: 720, noturnas: 0, extras: 0 }, calculadoEm: null, atrasos: 0, faltas: 0, atrasoMin: 0, diasTrabalhados: 2, doCalculo: null, dias };
        p.secullum.mes = (async () => ({ competencia: DEZEMBRO, estado: 'ligado', pessoas: [dela] })) as any;
      };
      const c = await cena(OS_DOIS, async ({ casa, helena }) => {
        await q(`insert into secullum_loja_periodo (tenant_id, unidade_id, de) values ($1, $2, '2026-11-20 00:00-03')`, [casa.t, casa.centro]);
        responder(helena, casa.centro, [lido('2026-12-21'), lido('2026-12-22')]);
      });
      const { casa, helena, quem: [, paulo] } = c;
      responder(helena, casa.centro, [lido('2026-12-21'), dia('2026-12-22', { situacao: 'nao_lido', batidas: [], horas: null })]);
      await comparar(c);
      expect((await naTela(casa)).mudou).toEqual([]);

      await apagarAFolha(casa);
      expect((await outroAoPaulo(c)).frase).toBe('Link novo mandado a Paulo. O anterior não abre mais. O arquivo se apagou, e agora não deu para fazer de novo: ponto do mês.');
      const { pagina: x } = await abrir(doEmail(paulo));
      expect(x.arquivos.map((a) => a.nome)).toEqual(['jornada-nova.xlsx']);
      expect(x.partes.find((y) => y.id === 'ponto')!.faltas).toContain('O arquivo desta parte se apagou quando os links venceram. Peça à loja.');
      // Lida inteira de novo, ela volta no link seguinte.
      responder(helena, casa.centro, [lido('2026-12-21'), lido('2026-12-22')]);
      expect((await outroAoPaulo(c)).frase).toBe('Link novo mandado a Paulo. O anterior não abre mais.');
      expect((await abrir(doEmail(paulo))).pagina.arquivos.map((a) => a.nome)).toContain('horas-e-faltas.xlsx');
    });

    it('com o ponto já resumido, a mudança aparece no total da pessoa, e a correção vai do mesmo jeito', async () => {
      const c = await cena();
      const { casa, quem: [, paulo] } = c;
      const m = await guardado(casa);
      const [ponto] = await lerRetratos(p.db, casa.t, m.id, ['ponto']);
      await gravarLinhas(p.db, casa.t, m.id, 'ponto', resumidas('ponto', ponto.linhas!));
      await comparar(c);
      expect((await naTela(casa)).mudou).toEqual([]);
      await sairAs(c, '2026-12-21', '23:00');
      await comparar(c);
      const linha = { oQue: 'Helena Castro, o mês inteiro', antes: 'Sem horas extras, faltas nem atrasos', depois: '1 h extras e 1 h da noite', efeito: '1 hora extra a mais, no horário da noite' };
      expect((await naTela(casa)).mudou).toEqual([{ parte: 'ponto', ...linha, em: expect.any(String) }]);
      await corrigir(c, await toque(c));
      expect((await abrir(doEmail(paulo))).pagina.correcoes[0].linhas).toEqual([linha]);
      await comparar(c);
      expect((await naTela(casa)).mudou).toEqual([]);
    });
  });

  it('cada loja e cada empresa com o que é dela: o gerente vê a linha sem mandar, e da contagem só o item', async () => {
    const contar = async ({ casa }: { casa: CasaDoPacote }) => {
      const item = await casa.por('item_estoque', { nome: 'Farinha de trigo', unidade_medida: 'kg', unidade_id: casa.centro });
      await casa.por('movimento_estoque', { unidade_id: casa.centro, item_id: item, tipo: 'entrada', quantidade: 20, data: '2026-12-05', created_at: as('2026-12-05', '10:00'), custo_unitario: 5 });
      await q(`insert into estoque_snapshot (tenant_id, unidade_id, item_id, data, saldo, custo_medio) values ($1, $2, $3, '2026-12-31', 20, 5)`, [casa.t, casa.centro, item]);
      const lista = await casa.por('contagem_lista', { nome: 'Contagem do ano', unidade_id: casa.centro });
      const execucao = await casa.por('contagem_execucao', { lista_id: lista, data: '2027-01-02', status: 'concluida', concluida_em: as('2027-01-02', '10:30') });
      await casa.por('contagem_item', { execucao_id: execucao, item_id: item, saldo_sistema: 20, contado: 18, contado_em: as('2027-01-02', '10:00') });
    };
    const [c, vizinha] = [await cena(OS_DOIS, contar), await cena()];
    const { casa } = c;
    await sairAs(c, '2026-12-21', '23:00');
    await q('update contagem_item set contado = 15 where tenant_id = $1', [casa.t]);
    await comparar(c);
    await comparar(vizinha);

    const doPresidente = (await naTela(casa)).mudou;
    expect(doPresidente.map((x) => [x.parte, x.oQue, x.efeito])).toEqual([['estoque', 'Loja Centro, Farinha de trigo', 'R$ 15,00 a menos'], ['ponto', A_SAIDA.oQue, A_SAIDA.efeito]]);
    const marina = await casa.pessoa('Marina', 'gerente', true, { ver_valores: true });
    const doGerente = async (u: AuthUser, loja: string) => ((await mes.ver(u, loja, {})) as MesDoGerente).mudou;
    expect(await doGerente(marina, casa.centro)).toEqual([{ ...doPresidente[0], antes: null, depois: null, efeito: null }, doPresidente[1]]);
    await expect(corrigir(c, await toque(c), marina)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
    const carlos = await casa.pessoa('Carlos', 'gerente', false);
    await q('update colaborador set unidade_id = $2 where id = $1', [carlos.colaboradorId, casa.norte]);
    expect(await doGerente(carlos, casa.norte)).toEqual([]);

    // A empresa ao lado não mudou nada, e o que mudou aqui não se manda por lá.
    expect([(await naTela(vizinha.casa)).mudou, (await naTela(vizinha.casa)).correcao]).toEqual([[], null]);
    await expect(corrigir(c, await toque(c), vizinha.casa.paulo)).rejects.toMatchObject(codigo('NADA_MUDOU'));
    expect([await correcoes(casa), await correcoes(vizinha.casa), correio.emails]).toEqual([0, 0, []]);
    const semMandar = await p.novaEmpresa();
    await expect(corrigir(c, await toque(c), semMandar.paulo)).rejects.toMatchObject(codigo('AINDA_NAO_FOI'));
  });

  it('o corpo é só a marca da tela, a chave e o PIN; sem o e-mail ou o WhatsApp da loja, ela diz antes do PIN', async () => {
    const c = await cena();
    await sairAs(c, '2026-12-21', '23:00');
    await comparar(c);
    const corpo = await toque(c, { pin: PIN_ERRADO });
    for (const torto of [{ ...corpo, versao: 'x' }, { ...corpo, chave: '1' }, { ...corpo, partes: ['ponto'] }, { ...corpo, pessoaId: randomUUID() }, {}, null]) await expect(corrigir(c, torto)).rejects.toBeInstanceOf(BadRequestException);
    await c.casa.semWhatsapp();
    await expect(corrigir(c, corpo)).rejects.toMatchObject(codigo('SEM_WHATSAPP'));
    expect([await correcoes(c.casa), correio.emails]).toEqual([0, []]);
  });

  it('desligado, a correção não lê o banco', async () => {
    const c = await cena();
    delete process.env.PACOTE_DO_CONTADOR;
    const [lido, transacao] = [jest.spyOn(p.db, 'execute'), jest.spyOn(p.db, 'transaction')];
    try {
      await expect(corrigir(c, { chave: randomUUID(), versao: '0'.repeat(32), pin: PIN })).rejects.toMatchObject(codigo('PACOTE_INDISPONIVEL'));
      expect([lido.mock.calls.length, transacao.mock.calls.length]).toEqual([0, 0]);
    } finally {
      process.env.PACOTE_DO_CONTADOR = '1';
      lido.mockRestore();
      transacao.mockRestore();
    }
  });

  it('a trilha, a auditoria e o log não levam o que mudou, nem contato, endereço ou PIN', async () => {
    const trilha = await q('select acao, detalhe from pacote_evento', []);
    expect(new Set(trilha.map((x) => x.acao))).toEqual(new Set(['mandado', 'abriu', 'recebido', 'mudou', 'correcao', 'outro_link', 'pessoa_saiu']));
    expect(semSorteio([p.auditados, trilha, logs])).not.toMatch(new RegExp(`Helena|Farinha|Saída às|contabilhorizonte|${PIN}|${PIN_ERRADO}|/k/`));
  });
});
