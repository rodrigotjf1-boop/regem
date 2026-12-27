import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { abrirZip } from '../../common/abrir-zip.teste-spec';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigo, PIN, recusou, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import type { Baixa } from './pacote-arquivos.service';
import type { Entrega } from './pacote-baixar.service';
import { as, DEZEMBRO, montarPacote, SEGREDOS, type CasaDoPacote } from './pacote-banco.teste-spec';
import type { MesDoPresidente } from './pacote-mes.service';
import type { Aberta } from './pacote-pagina.service';
import { resumoDe } from './pacote.link';
import type { PaginaDoEscritorio } from './pacote.pagina';
import type { Cuida } from './pacote.partes';
import { VagasDeBaixar } from './pacote.vagas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A página que o escritório abre, contra o Postgres e com os serviços de verdade: o código, a sessão, o que cada um vê e baixa, o recibo, a pergunta e o
// pedido de outro link. Só o Resend, o WhatsApp e o lugar das fotos são de mentira. A correção tem a spec dela.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(240_000);

type Pessoa = { id: string; email: string; whatsapp: string; endereco: string };
const SAIU = { saiu: true, frase: null, oi: null };
const outroCodigo = (c: string): string => String((Number(c) + 1) % 1_000_000).padStart(6, '0');
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const recusaDe = (pedido: Promise<unknown>): Promise<any> => pedido.then(() => null, (e: any) => e.response);

async function bytesDe({ baixa }: { baixa: Baixa }): Promise<Buffer> {
  if ('bytes' in baixa) return baixa.bytes;
  const pedacos: Buffer[] = [];
  for await (const x of baixa.pedacos) pedacos.push(x);
  return Buffer.concat(pedacos);
}

comBanco('a página do escritório (Postgres)', () => {
  const p = montarPacote('pacote_pagina');
  const { q, mes, envio, pagina, pessoas, correio } = p;
  const logs: string[] = [];
  /** O que a spec viu passar e não pode ficar escrito em lugar nenhum. */
  const [abertos, codigos] = [new Set<string>(), new Set<string>()];

  const naTela = async (casa: CasaDoPacote): Promise<MesDoPresidente> => (await mes.ver(casa.paulo, null, {})) as MesDoPresidente;
  const um = async (texto: string, ...params: unknown[]): Promise<any> => (await q(texto, params))[0];
  const naVez = (casa: CasaDoPacote) => (c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pacote:${casa.t}`]);
  const guardar = (x: Pessoa): void => {
    x.endereco = correio.enderecoPara(x.email);
    abertos.add(x.endereco);
  };
  const mandarOMes = async (casa: CasaDoPacote, quem: Pessoa[]): Promise<void> => {
    const { envio: previsto } = await naTela(casa);
    await envio.mandar(casa.paulo, DEZEMBRO, { chave: randomUUID(), versao: previsto!.versao, pin: PIN, confirmacao: previsto!.digite });
    quem.forEach(guardar);
    correio.limpar();
  };
  const outroLink = async (casa: CasaDoPacote, x: Pessoa): Promise<Pessoa> => {
    const { partes } = (await naTela(casa)).mandado!.pessoas.find((y) => y.id === x.id)!.outro!;
    await envio.outroLink(casa.paulo, DEZEMBRO, { chave: randomUUID(), pessoaId: x.id, partes });
    const novo = { ...x };
    guardar(novo);
    correio.limpar();
    return novo;
  };
  const entrar = async (casa: CasaDoPacote, nome: string, cuida: Cuida): Promise<Pessoa> => ({ ...(await casa.recebe(nome, cuida)), endereco: '' });
  /** Uma empresa com uma venda e o mês já mandado. */
  const pequena = async (...quem: [string, Cuida][]): Promise<{ casa: CasaDoPacote; quem: Pessoa[] }> => {
    const casa = await p.novaEmpresa();
    const L: Pessoa[] = [];
    for (const [nome, cuida] of quem) L.push(await entrar(casa, nome, cuida));
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    await mandarOMes(casa, L);
    return { casa, quem: L };
  };

  const doLink = (x: Pessoa): Promise<any> =>
    um('select aberturas, erros, codigos, codigo_hash is not null as codigo, parado_porque as parado from pacote_envio where link_hash = $1', resumoDe(x.endereco));
  const vencer = (x: Pessoa) => q(`update pacote_envio set vence_em = clock_timestamp() - interval '1 second' where link_hash = $1`, [resumoDe(x.endereco)]);
  const pedirCodigo = async (x: Pessoa): Promise<string> => {
    await q(`update pacote_envio set codigo_pedido_em = codigo_pedido_em - interval '61 seconds' where link_hash = $1`, [resumoDe(x.endereco)]);
    expect(await pagina.codigo(x.endereco)).toEqual(SAIU);
    const c = correio.codigoPara(x.whatsapp);
    codigos.add(c);
    return c;
  };
  const abrir = async (x: Pessoa): Promise<Aberta> => {
    const r = await pagina.abrir(x.endereco, { codigo: await pedirCodigo(x) });
    abertos.add(r.sessao);
    return r;
  };
  const estado = async (x: Pessoa, sessao?: string): Promise<string> => {
    const v = await pagina.ver(x.endereco, sessao);
    return v.tipo === 'mes' ? v.estado : v.tipo;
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
    // O relógio do JavaScript está parado, e o limite por minuto não passaria nunca: cada teste começa com as vagas livres.
    Object.assign(p.baixar, { vagas: new VagasDeBaixar() });
  });

  describe('o código', () => {
    it('ler o endereço não tem efeito nenhum; o código vai ao WhatsApp, abre uma vez, e a sessão abre a página de novo', async () => {
      const { casa, quem: [rita] } = await pequena(['Rita Moraes', 'fiscal']);
      const fechada = await pagina.ver(rita.endereco);
      expect(fechada).toEqual({
        tipo: 'mes', estado: 'codigo', empresa: 'Rede de Teste', mes: DEZEMBRO, topo: 'Dezembro de 2026 · Rita Moraes · vale até segunda, 11/01', titulo: 'Digite o código',
        texto: `Ele vai para o seu WhatsApp, de final ${rita.whatsapp.slice(-2)}, e vale por 10 minutos.`, final: rita.whatsapp.slice(-2), outro: { pode: false, feito: false },
      });
      expect(await pagina.ver(rita.endereco, 'x'.repeat(32))).toEqual(fechada);
      expect([await doLink(rita), correio.whatsapps, await q('select 1 from pacote_abertura where tenant_id = $1', [casa.t])]).toEqual([{ aberturas: 0, erros: 0, codigos: 0, codigo: false, parado: null }, [], []]);

      const c = await pedirCodigo(rita);
      expect(correio.whatsapps.map((w) => [w.numero, w.texto])).toEqual([
        [rita.whatsapp, `${c} é o código para abrir o pacote de dezembro de Rede de Teste. Ele vale por 10 minutos. Se não foi você que pediu, ignore: a página não abre sem ele.`],
      ]);
      const aberta = await pagina.abrir(rita.endereco, { codigo: `${c.slice(0, 3)} ${c.slice(3)}` });
      abertos.add(aberta.sessao);
      expect(aberta.pagina.recibo.rotulo).toBe('Recebi');
      expect(await pagina.ver(rita.endereco, aberta.sessao)).toEqual({ tipo: 'mes', estado: 'aberta', pagina: aberta.pagina });
      expect([await estado(rita), await estado(rita, 'x'.repeat(32))]).toEqual(['codigo', 'codigo']);
      await expect(pagina.abrir(rita.endereco, { codigo: c })).rejects.toMatchObject(codigo('SEM_CODIGO'));
      expect(await doLink(rita)).toEqual({ aberturas: 1, erros: 0, codigos: 1, codigo: false, parado: null });
      expect(await q('select numero, sessao_hash as sessao from pacote_abertura where tenant_id = $1', [casa.t])).toEqual([{ numero: 1, sessao: resumoDe(aberta.sessao) }]);
      expect((await naTela(casa)).mandado!.pessoas[0].abriu).toEqual({ vezes: 1, em: expect.stringMatching(/^2027-01-04T12:/) });
      // A sessão tem fim.
      await q(`update pacote_envio set codigo_pedido_em = null where tenant_id = $1`, [casa.t]);
      expect(await um(`select sessao_vence_em - clock_timestamp() between interval '119 minutes' and interval '2 hours' as duas from pacote_abertura where tenant_id = $1`, casa.t)).toEqual({ duas: true });
    });

    it('um código por minuto; o novo aposenta o anterior, e o certo zera os errados', async () => {
      const { quem: [rita] } = await pequena(['Rita Moraes', 'fiscal']);
      const primeiro = await pedirCodigo(rita);
      await expect(pagina.codigo(rita.endereco)).rejects.toMatchObject(codigo('ESPERE'));
      const segundo = await pedirCodigo(rita);
      if (primeiro !== segundo) await expect(pagina.abrir(rita.endereco, { codigo: primeiro })).rejects.toMatchObject(codigo('CODIGO_ERRADO', { restam: 4 }));
      for (const torto of ['12345', '1234567', 'abcdef', '']) await expect(pagina.abrir(rita.endereco, { codigo: torto })).rejects.toMatchObject(codigo('CODIGO_FORMATO'));
      for (const torto of [{}, { codigo: 123456 }, { codigo: segundo, endereco: rita.endereco }]) await expect(pagina.abrir(rita.endereco, torto)).rejects.toBeInstanceOf(BadRequestException);
      abertos.add((await pagina.abrir(rita.endereco, { codigo: segundo })).sessao);
      expect(await doLink(rita)).toMatchObject({ aberturas: 1, erros: 0, codigos: 2 });

      // Passados os dez minutos, ele não abre, e a tentativa não conta como errada.
      const terceiro = await pedirCodigo(rita);
      await q(`update pacote_envio set codigo_vence_em = clock_timestamp() where link_hash = $1`, [resumoDe(rita.endereco)]);
      await expect(pagina.abrir(rita.endereco, { codigo: terceiro })).rejects.toMatchObject(codigo('SEM_CODIGO'));
      expect(await doLink(rita)).toMatchObject({ aberturas: 1, erros: 0 });
    });

    it('dois toques: um código sai, e o mesmo código abre uma vez só', async () => {
      const { casa, quem: [rita] } = await pequena(['Rita Moraes', 'fiscal']);
      const linha = (c: any) => c.query('select 1 from pacote_envio where link_hash = $1 for update', [resumoDe(rita.endereco)]);
      const pedidos = await p.cruzar(linha, [() => pagina.codigo(rita.endereco), () => pagina.codigo(rita.endereco)]);
      expect([pedidos.map(recusou).sort(), correio.whatsapps.length]).toEqual([['ESPERE', 'passou'], 1]);
      const c = correio.codigoPara(rita.whatsapp);
      codigos.add(c);
      const L = await p.cruzar(naVez(casa), [() => pagina.abrir(rita.endereco, { codigo: c }), () => pagina.abrir(rita.endereco, { codigo: c })]);
      expect([L.map(recusou).sort(), await doLink(rita)]).toEqual([['SEM_CODIGO', 'passou'], { aberturas: 1, erros: 0, codigos: 1, codigo: false, parado: null }]);
    });

    it('cinco errados param o link, a loja vê, e nem o certo abre mais', async () => {
      const { casa, quem: [rita, paulo] } = await pequena(['Rita Moraes', 'fiscal'], ['Paulo Siqueira', 'folha']);
      const { sessao } = await abrir(rita);
      const c = await pedirCodigo(rita);
      const errar = () => pagina.abrir(rita.endereco, { codigo: outroCodigo(c) });
      for (const restam of [4, 3, 2, 1]) await expect(errar()).rejects.toMatchObject(codigo('CODIGO_ERRADO', { restam }));
      await expect(errar()).rejects.toMatchObject(codigo('CODIGO_PARADO', { restam: 0 }));
      for (const pedido of [() => pagina.abrir(rita.endereco, { codigo: c }), () => pagina.codigo(rita.endereco)]) {
        const r = await recusaDe(pedido());
        expect([r.code, r.details.link.estado, r.details.link.outro]).toEqual(['LINK_NAO_ABRE', 'parou', { pode: true, feito: false }]);
      }
      // A página que estava aberta fecha junto. A da outra pessoa não tem nada com isso.
      expect([await estado(rita, sessao), await estado(paulo)]).toEqual(['parou', 'codigo']);
      expect((await naTela(casa)).avisos).toEqual([
        { pessoaId: rita.id, tom: 'erro', titulo: 'O link de Rita parou', texto: expect.stringMatching(/^O código foi errado 5 vezes, em segunda, 04\/01, às 09:\d\d\. Fale com Rita antes de mandar outro\.$/) },
      ]);
      expect(p.auditou(casa.t, 'pacote_contador_link').map((a) => [a.detalhe, a.origem, a.atorPerfil])).toEqual([[{ mes: DEZEMBRO, o_que: 'parou' }, 'pagina', 'escritorio']]);
    });

    it('oito errados juntos contam cinco e param uma vez', async () => {
      const { casa, quem: [rita] } = await pequena(['Rita Moraes', 'fiscal']);
      const c = await pedirCodigo(rita);
      const L = await p.cruzar(
        (cliente) => cliente.query('select 1 from pacote_envio where link_hash = $1 for update', [resumoDe(rita.endereco)]),
        Array.from({ length: 8 }, () => () => pagina.abrir(rita.endereco, { codigo: outroCodigo(c) })),
      );
      expect([L.filter((r) => recusou(r) === 'CODIGO_ERRADO').length, L.filter((r) => recusou(r) === 'passou').length, await doLink(rita)]).toEqual([4, 0, { aberturas: 0, erros: 5, codigos: 1, codigo: false, parado: 'erros' }]);
      expect([(await q(`select 1 from pacote_evento where tenant_id = $1 and acao = 'link_parou'`, [casa.t])).length, p.auditou(casa.t, 'pacote_contador_link').length]).toEqual([1, 1]);
    });

    it('abre dez vezes. A décima vale até o fim dela, e depois só com outro link', async () => {
      const { quem: [rita] } = await pequena(['Rita Moraes', 'fiscal']);
      let ultima = '';
      for (let i = 0; i < 10; i++) ultima = (await abrir(rita)).sessao;
      expect(await doLink(rita)).toMatchObject({ aberturas: 10, codigos: 10 });
      const r = await recusaDe(pagina.codigo(rita.endereco));
      expect([r.code, r.message, r.details.link.estado]).toEqual(['LINK_NAO_ABRE', 'Este link já foi aberto 10 vezes', 'esgotou']);
      expect([await estado(rita), await estado(rita, ultima)]).toEqual(['esgotou', 'aberta']);
    });

    it('o que não saiu é dito e não faz esperar: fora das 24 horas, a página dá o "oi" pronto, e depois dele o código sai', async () => {
      const { casa, quem: [rita] } = await pequena(['Rita Moraes', 'fiscal']);
      await casa.peloOficial();
      await q(`update cardapio_config set wa_cloud_numero = '+55 21 5555-0100' where tenant_id = $1`, [casa.t]);
      const semSair = await pagina.codigo(rita.endereco);
      expect(semSair).toEqual({ saiu: false, frase: expect.stringContaining('Mande um "oi" para ela e peça o código de novo.'), oi: { link: expect.stringMatching(/^https:\/\/wa\.me\/552155550100\?text=Oi/), numero: '(21) 5555-0100' } });
      expect([correio.whatsapps, await doLink(rita)]).toEqual([[], { aberturas: 0, erros: 0, codigos: 1, codigo: false, parado: null }]);
      await casa.por('whatsapp_mensagem', { telefone: rita.whatsapp, direcao: 'entrada', texto: 'oi' });
      expect(await pagina.codigo(rita.endereco)).toEqual(SAIU);
      const c = correio.codigoPara(rita.whatsapp);
      codigos.add(c);
      abertos.add((await pagina.abrir(rita.endereco, { codigo: c })).sessao);

      // Sem resposta do WhatsApp, o código pode ter chegado: ele continua valendo, e dá para pedir outro na hora.
      await q(`update pacote_envio set codigo_pedido_em = null where tenant_id = $1`, [casa.t]);
      correio.proximos.whatsapp.push(new Error('(504)'));
      expect(await pagina.codigo(rita.endereco)).toEqual({ saiu: false, frase: 'Não deu para saber se o código saiu. Se ele não chegou, peça de novo.', oi: null });
      expect((await doLink(rita)).codigo).toBe(true);
      expect(await pagina.codigo(rita.endereco)).toEqual(SAIU);
      await casa.semWhatsapp();
      await q(`update pacote_envio set codigo_pedido_em = null where tenant_id = $1`, [casa.t]);
      expect(await pagina.codigo(rita.endereco)).toEqual({ saiu: false, frase: 'O código não saiu: a loja está sem WhatsApp no Regem. Avise a loja.', oi: null });
    });

    it('trinta códigos no mesmo link é o limite, e a saída é pedir outro', async () => {
      const { casa, quem: [rita] } = await pequena(['Rita Moraes', 'fiscal']);
      await q('update pacote_envio set codigos = 29 where tenant_id = $1', [casa.t]);
      await pedirCodigo(rita);
      await q(`update pacote_envio set codigo_pedido_em = null where tenant_id = $1`, [casa.t]);
      expect((await recusaDe(pagina.codigo(rita.endereco))).message).toBe('Este link já mandou códigos demais');
      expect((await pagina.pedirOutro(rita.endereco)).frase).toBe('Pedido mandado. A loja vê no Regem, e o link novo chega no seu e-mail.');
      expect((await naTela(casa)).avisos.map((a) => a.titulo)).toEqual(['Rita pediu outro link']);
    });
  });

  describe('o que cada um vê e baixa', () => {
    let casa: CasaDoPacote;
    let vizinha: { casa: CasaDoPacote; quem: Pessoa[] };
    let [rita, paulo] = [{}, {}] as Pessoa[];
    let [daRita, doPaulo] = [{}, {}] as Aberta[];
    let antes: Record<'rita' | 'paulo', PaginaDoEscritorio>;
    const comoVe = (x: Pessoa, u: AuthUser = casa.paulo) => pagina.comoOContadorVe(u, DEZEMBRO, x.id);
    const baixar = (x: Pessoa, a: Aberta, nome: string): Promise<Entrega> => pagina.arquivo(x.endereco, a.sessao, a.pagina.arquivos.find((y) => y.nome === nome)!.id!);
    /** Baixa e solta a vaga, como a porta faz quando a resposta acaba. */
    const inteiro = async (pedido: Promise<Entrega>): Promise<Buffer> => {
      const e = await pedido;
      try {
        return await bytesDe(e);
      } finally {
        e.soltar();
      }
    };

    beforeAll(async () => {
      casa = await p.novaEmpresa();
      await p.semearDezembro(casa);
      [rita, paulo] = [await entrar(casa, 'Rita Moraes', 'fiscal'), await entrar(casa, 'Paulo Siqueira', 'folha')];
      antes = { rita: await comoVe(rita), paulo: await comoVe(paulo) };
      await mandarOMes(casa, [rita, paulo]);
      [daRita, doPaulo] = [await abrir(rita), await abrir(paulo)];
      vizinha = await pequena(['Ivo Braga', 'tudo']);
    });

    it('cada página tem só as partes de quem a abriu; quem cuida do fiscal não vê a folha, e o contrário também não', () => {
      const [fiscal, folha] = [daRita.pagina, doPaulo.pagina];
      expect(fiscal.partes.map((x) => x.id)).toEqual(['emitidas', 'compra', 'vendas', 'bebida', 'estoque', 'areceber', 'extrato']);
      expect(folha.partes.map((x) => x.id)).toEqual(['ponto', 'equipe', 'jornada']);
      expect(fiscal.faixas).toEqual([{
        tom: 'info', titulo: 'Aqui está a sua parte de dezembro',
        texto: 'São 7 partes: notas emitidas, notas de compra, vendas do mês, bebida de revenda, contagem de 31/12, vendido e não recebido e extrato do banco.',
      }]);
      expect([fiscal.naoVao, folha.naoVao]).toEqual([null, 'Ainda não vai pelo Regem: gorjeta.']);
      expect(fiscal.arquivos.map((a) => a.nome).sort()).toEqual([
        'a-receber-em-31-12.xlsx', 'bebida-de-revenda.xlsx', 'contagem-31-12.xlsx', 'cupons-do-atacarejo.pdf', 'extrato-centro.ofx', 'extrato-norte.ofx', 'notas-de-compra.zip', 'notas-emitidas-centro.zip',
        'relacao-das-notas.xlsx', 'vendas-de-dezembro.xlsx',
      ]);
      expect(folha.arquivos.map((a) => a.nome).sort()).toEqual(['horas-e-faltas.xlsx', 'jornada-nova.xlsx', 'mudancas-da-equipe.xlsx', 'ponto-centro.pdf', 'ponto-norte.pdf']);
      expect(JSON.stringify(fiscal)).not.toMatch(/Helena|Igor|Paula|Fábio|Carla|falta de batida/);
      expect(JSON.stringify(folha)).not.toMatch(/R\$|extrato|venda sem nota/);
      // O que a loja sabe que falta vai dito em cada parte, e nenhum arquivo da gorjeta é prometido.
      expect(folha.partes.find((x) => x.id === 'ponto')!.faltas).toContain('Helena: sem a saída em 03/12');
      expect(folha.avisos.length).toBeGreaterThan(0);
      for (const segredo of Object.values(SEGREDOS)) expect(JSON.stringify([fiscal, folha])).not.toContain(segredo);
    });

    it('o presidente vê a mesma página: antes do envio, com o que iria; depois, com o que foi', async () => {
      const doArquivo = (x: PaginaDoEscritorio) => ({ ...x, recibo: null, arquivos: x.arquivos.map(({ parte, nome, detalhe }) => ({ parte, nome, detalhe })) });
      const semId = (x: PaginaDoEscritorio) => ({ ...x, arquivos: x.arquivos.map((a) => ({ ...a, id: null })) });
      for (const [x, previa, aberta] of [[rita, antes.rita, daRita], [paulo, antes.paulo, doPaulo]] as const) {
        expect(doArquivo(previa)).toEqual(doArquivo(aberta.pagina));
        expect([previa.recibo, previa.arquivos.every((a) => a.id === null && a.bytes === null)]).toEqual([{ rotulo: null, confirmouEm: null }, true]);
        expect(await comoVe(x)).toEqual(semId(aberta.pagina));
      }
      await expect(comoVe({ ...rita, id: randomUUID() })).rejects.toMatchObject(codigo('PESSOA_NAO_ENCONTRADA'));
      await expect(comoVe(vizinha.quem[0])).rejects.toMatchObject(codigo('PESSOA_NAO_ENCONTRADA'));
      await expect(comoVe(rita, await casa.pessoa('Marina', 'gerente', true))).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      // Quem entrou depois do envio: o que o link dela levaria.
      const ivo = await entrar(casa, 'Ivo Braga', 'tudo');
      const doIvo = await comoVe(ivo);
      expect([doIvo.partes.length, doIvo.arquivos.length, doIvo.recibo.rotulo]).toEqual([10, 15, null]);
      await pessoas.remover(casa.paulo, ivo.id, { versao: 0 });
    });

    it('o arquivo que baixa é o que foi guardado no envio, byte a byte', async () => {
      for (const [x, aberta] of [[rita, daRita], [paulo, doPaulo]] as const)
        for (const a of aberta.pagina.arquivos.filter((y) => y.bytes !== null)) {
          const bytes = await inteiro(pagina.arquivo(x.endereco, aberta.sessao, a.id!));
          const guardado = await um('select sha256, bytes from pacote_arquivo where id = $1', a.id);
          expect([a.nome, sha(bytes), bytes.length, a.bytes]).toEqual([a.nome, guardado.sha256, guardado.bytes, guardado.bytes]);
        }
      // Os que se refazem saem da lista daquele dia.
      const notas = abrirZip(await inteiro(baixar(rita, daRita, 'notas-emitidas-centro.zip')));
      expect(Object.keys(notas)).toHaveLength(6);
    });

    it('o arquivo de outra parte, de outro mês ou de outra empresa não existe para ela', async () => {
      const daFolha = doPaulo.pagina.arquivos[0].id!;
      const doVizinho = (await abrir(vizinha.quem[0])).pagina.arquivos[0].id!;
      for (const id of [daFolha, doVizinho, randomUUID(), '1', '']) await expect(pagina.arquivo(rita.endereco, daRita.sessao, id)).rejects.toMatchObject(codigo('ARQUIVO_NAO_ENCONTRADO'));
      // A sessão de um não abre o link do outro.
      for (const sessao of [undefined, '', 'x'.repeat(32), doPaulo.sessao]) {
        await expect(pagina.arquivo(rita.endereco, sessao, daRita.pagina.arquivos[0].id!)).rejects.toMatchObject(codigo('SESSAO_VENCIDA'));
        await expect(pagina.tudo(rita.endereco, sessao)).rejects.toMatchObject(codigo('SESSAO_VENCIDA'));
      }
    });

    it('"Baixar tudo" leva só o que é dela', async () => {
      const [fiscal, folha] = [abrirZip(await inteiro(pagina.tudo(rita.endereco, daRita.sessao))), abrirZip(await inteiro(pagina.tudo(paulo.endereco, doPaulo.sessao)))];
      expect(Object.keys(folha).sort()).toEqual(['centro/ponto-centro.pdf', 'horas-e-faltas.xlsx', 'jornada-nova.xlsx', 'mudancas-da-equipe.xlsx', 'norte/ponto-norte.pdf']);
      expect(Object.keys(fiscal).filter((n) => /ponto|horas|equipe|jornada/.test(n))).toEqual([]);
      expect(Object.keys(fiscal)).toEqual(expect.arrayContaining(['vendas-de-dezembro.xlsx', 'cupons-do-atacarejo.pdf', 'centro/extrato-centro.ofx']));
    });

    it('o que pesa ocupa uma vaga até a resposta acabar: um por vez no link, dois em toda a nuvem', async () => {
      const daRitaNaFila = await pagina.tudo(rita.endereco, daRita.sessao);
      await expect(baixar(rita, daRita, 'notas-emitidas-centro.zip')).rejects.toMatchObject(codigo('JA_BAIXANDO'));
      // O leve não espera por ninguém.
      expect((await inteiro(baixar(rita, daRita, 'vendas-de-dezembro.xlsx'))).length).toBeGreaterThan(0);
      const doPauloNaFila = await pagina.tudo(paulo.endereco, doPaulo.sessao);
      const ivo = vizinha.quem[0];
      const doIvo = await abrir(ivo);
      await expect(pagina.tudo(ivo.endereco, doIvo.sessao)).rejects.toMatchObject(codigo('MUITOS_BAIXANDO'));
      daRitaNaFila.soltar();
      doPauloNaFila.soltar();
      await inteiro(pagina.tudo(ivo.endereco, doIvo.sessao));
      // A recusa também devolve a vaga.
      p.fotos.foraDoAr = true;
      for (let i = 0; i < 2; i++) await expect(baixar(rita, daRita, 'cupons-do-atacarejo.pdf')).rejects.toMatchObject({ status: 503 });
      p.fotos.foraDoAr = false;
      expect((await inteiro(baixar(rita, daRita, 'cupons-do-atacarejo.pdf'))).subarray(0, 5).toString()).toBe('%PDF-');
    });

    it('a falha que não tem recusa própria vira uma frase, e o log não diz o valor de consulta nenhuma', async () => {
      const falha = jest.spyOn(p.arquivos, 'tudo').mockRejectedValue(Object.assign(new Error(`deu errado com ${rita.email}`), { code: 'XX000' }));
      logs.length = 0;
      await expect(pagina.tudo(rita.endereco, daRita.sessao)).rejects.toMatchObject(codigo('NAO_BAIXOU'));
      falha.mockRestore();
      expect([logs.length, logs.join()]).toEqual([1, expect.stringContaining('XX000')]);
      expect(logs.join()).not.toContain(rita.email);
      expect((await inteiro(pagina.tudo(rita.endereco, daRita.sessao))).length).toBeGreaterThan(0);
    });

    it('apagada a folha, a página deixa de prometer os arquivos dela, e quem ainda tenta lê por quê', async () => {
      const folha = await q('select id::text as id, conteudo, feito_em from pacote_arquivo where tenant_id = $1 and pessoal', [casa.t]);
      await q('update pacote_arquivo set conteudo = null, apagado_em = clock_timestamp() where tenant_id = $1 and pessoal', [casa.t]);
      const agora = await pagina.ver(paulo.endereco, doPaulo.sessao);
      expect(agora).toMatchObject({ estado: 'aberta', pagina: { arquivos: [], partes: [{ id: 'ponto' }, { id: 'equipe' }, { id: 'jornada' }] } });
      await expect(pagina.arquivo(paulo.endereco, doPaulo.sessao, folha[0].id)).rejects.toMatchObject(codigo('ARQUIVO_APAGADO'));
      // Feito de novo, depois do envio, o arquivo diz o dia.
      for (const a of folha) await q('update pacote_arquivo set conteudo = $2, apagado_em = null, feito_em = $3 where id = $1', [a.id, a.conteudo, as('2027-01-06', '10:00')]);
      const refeitos = ((await pagina.ver(paulo.endereco, doPaulo.sessao)) as { pagina: PaginaDoEscritorio }).pagina.arquivos;
      expect([refeitos.length, new Set(refeitos.map((a) => a.refeitoEm))]).toEqual([5, new Set([new Date(as('2027-01-06', '10:00')).toISOString()])]);
      expect(daRita.pagina.arquivos.every((a) => a.refeitoEm === null)).toBe(true);
    });
  });

  describe('quando o link não abre mais', () => {
    it('vencido, a sessão cai junto; ela pede outro uma vez, a loja vê, e o antigo aponta o novo', async () => {
      const { casa, quem: [rita] } = await pequena(['Rita Moraes', 'fiscal']);
      const { sessao } = await abrir(rita);
      await expect(pagina.pedirOutro(rita.endereco)).rejects.toMatchObject(codigo('AINDA_ABRE'));
      await vencer(rita);
      expect(await pagina.ver(rita.endereco, sessao)).toMatchObject({ estado: 'venceu', titulo: 'Este link venceu', texto: 'Ele valia até segunda, 11/01. Peça outro à loja: ela manda com um toque.', outro: { pode: true, feito: false } });
      for (const pedido of [() => pagina.recebi(rita.endereco, sessao), () => pagina.tudo(rita.endereco, sessao), () => pagina.perguntar(rita.endereco, sessao, { chave: randomUUID(), texto: 'Oi' })])
        await expect(pedido()).rejects.toMatchObject(codigo('SESSAO_VENCIDA'));

      const L = await p.cruzar(naVez(casa), [() => pagina.pedirOutro(rita.endereco), () => pagina.pedirOutro(rita.endereco)]);
      expect(L.map(recusou)).toEqual(['passou', 'passou']);
      expect(await pagina.ver(rita.endereco)).toMatchObject({ texto: 'Ele valia até segunda, 11/01. O seu pedido já está com a loja, e o link novo chega no seu e-mail.', outro: { pode: true, feito: true } });
      expect((await naTela(casa)).avisos).toEqual([{ pessoaId: rita.id, tom: 'aviso', titulo: 'Rita pediu outro link', texto: expect.stringMatching(/^O de antes venceu em segunda, 11\/01\. Rita pediu outro em segunda, 04\/01, às 09:\d\d\.$/) }]);
      expect([(await q(`select 1 from pacote_evento where tenant_id = $1 and acao = 'pediu_outro_link'`, [casa.t])).length, p.auditou(casa.t, 'pacote_contador_link').map((a) => a.detalhe), correio.emails]).toEqual([
        1, [{ mes: DEZEMBRO, o_que: 'pediu_outro' }], [],
      ]);

      const novo = await outroLink(casa, rita);
      expect(await pagina.ver(rita.endereco)).toMatchObject({ estado: 'trocado', titulo: 'Este link foi trocado por outro', texto: expect.stringMatching(/^O mais novo foi para o seu e-mail em segunda, 04\/01, às 09:\d\d\.$/), outro: { pode: false } });
      await expect(pagina.pedirOutro(rita.endereco)).rejects.toMatchObject(codigo('AINDA_ABRE'));
      expect([(await naTela(casa)).avisos, (await abrir(novo)).pagina.recibo.rotulo]).toEqual([[], 'Recebi']);
    });

    it('o link de um contato que mudou, de quem saiu da lista, de uma empresa apagada ou inventado: a mesma resposta', async () => {
      const { casa, quem: [rita, ivo] } = await pequena(['Rita Moraes', 'fiscal'], ['Ivo Braga', 'tudo']);
      const { sessao } = await abrir(rita);
      await pessoas.mudar(casa.paulo, rita.id, { versao: 0, email: 'rita.nova@contabilhorizonte.exemplo', pin: PIN });
      const mudou = await recusaDe(pagina.ver(rita.endereco, sessao));
      // Conferido o contato novo, o link do antigo continua sem existir.
      await q('update pacote_pessoa set confirmado_em = clock_timestamp() where id = $1', [rita.id]);
      const conferiu = await recusaDe(pagina.ver(rita.endereco, sessao));
      await pessoas.remover(casa.paulo, ivo.id, { versao: 0 });
      const saiu = await recusaDe(pagina.ver(ivo.endereco));
      const apagada = await pequena(['Rita Moraes', 'fiscal']);
      await q('update empresa set deleted_at = now() where id = $1', [apagada.casa.t]);
      const semEmpresa = await recusaDe(pagina.ver(apagada.quem[0].endereco));
      const inventado = await recusaDe(pagina.ver('A'.repeat(32)));
      expect(inventado).toMatchObject({ code: 'LINK_VENCIDO', message: 'Este link não vale mais. Peça outro à loja.' });
      for (const r of [mudou, conferiu, saiu, semEmpresa]) expect(r).toEqual(inventado);
      for (const pedido of [() => pagina.codigo(rita.endereco), () => pagina.abrir(rita.endereco, { codigo: '123456' }), () => pagina.pedirOutro(rita.endereco), () => pagina.recebi(rita.endereco, sessao), () => pagina.ver('../../etc')])
        await expect(pedido()).rejects.toMatchObject(codigo('LINK_VENCIDO'));
    });

    it('a página do contato novo é a outra, pelo mesmo endereço, e o código dela também se pede por aqui', async () => {
      const { casa } = await pequena(['Rita Moraes', 'fiscal']);
      const { pessoa } = await pessoas.criar(casa.paulo, { chave: randomUUID(), nome: 'Ivo Braga', cuida: 'folha', email: 'ivo@contabilhorizonte.exemplo', whatsapp: '21 5555-0177', pin: PIN });
      const endereco = correio.enderecoPara('ivo@contabilhorizonte.exemplo');
      abertos.add(endereco);
      expect(await pagina.ver(endereco)).toMatchObject({ tipo: 'contato', nome: 'Ivo Braga', finalDoWhatsapp: '77', restam: 5, codigo: SAIU });
      await expect(pagina.codigo(endereco)).rejects.toMatchObject(codigo('ESPERE'));
      await expect(pagina.abrir(endereco, { codigo: '123456' })).rejects.toMatchObject(codigo('LINK_VENCIDO'));
      expect(pessoa.situacao).toBe('esperando');
    });
  });

  describe('com a página aberta', () => {
    it('"Recebi" anota uma vez, com dois toques juntos, e a loja vê', async () => {
      const { casa, quem: [rita, paulo] } = await pequena(['Rita Moraes', 'fiscal'], ['Paulo Siqueira', 'folha']);
      const { sessao } = await abrir(rita);
      const L = await p.cruzar(naVez(casa), [() => pagina.recebi(rita.endereco, sessao), () => pagina.recebi(rita.endereco, sessao)]);
      expect(L.map(recusou)).toEqual(['passou', 'passou']);
      const r = await pagina.recebi(rita.endereco, sessao);
      expect(r).toEqual({ frase: 'Anotado. A loja já sabe que o pacote chegou.', pagina: expect.objectContaining({ recibo: { rotulo: null, confirmouEm: expect.stringMatching(/^2027-01-04T12:/) } }) });
      expect(r.pagina.faixas[0]).toEqual({ tom: 'ok', titulo: 'Você confirmou o recebimento', texto: expect.stringMatching(/^Em segunda, 04\/01, às 09:\d\d\. A loja já sabe\. Se algo mudar, a correção chega no seu e-mail\.$/) });
      expect((await q('select pessoa_id::text as pessoa, correcao_id from pacote_recibo where tenant_id = $1', [casa.t]))).toEqual([{ pessoa: rita.id, correcao_id: null }]);
      expect((await naTela(casa)).mandado!.pessoas.map((x) => [x.nome, !!x.confirmouEm, x.espera])).toEqual([['Rita Moraes', true, null], ['Paulo Siqueira', false, 'mes']]);
      expect(p.auditou(casa.t, 'pacote_contador_recibo').map((a) => [a.detalhe, a.origem])).toEqual([[{ mes: DEZEMBRO }, 'pagina']]);
      expect(await estado(paulo)).toBe('codigo');
    });

    it('se o link é trocado enquanto ela toca, nada é confirmado: a página dela já não é a que vale', async () => {
      const { casa, quem: [rita] } = await pequena(['Rita Moraes', 'fiscal']);
      const { sessao } = await abrir(rita);
      const trocou = async (c: any) => {
        await naVez(casa)(c);
        await c.query(`update pacote_envio set parado_em = clock_timestamp(), parado_porque = 'outro' where tenant_id = $1`, [casa.t]);
      };
      const chave = randomUUID();
      const L = await p.cruzar(trocou, [() => pagina.recebi(rita.endereco, sessao), () => pagina.perguntar(rita.endereco, sessao, { chave, texto: 'Falta uma nota' })]);
      expect(L.map(recusou)).toEqual(['SESSAO_VENCIDA', 'SESSAO_VENCIDA']);
      expect([await q('select 1 from pacote_recibo where tenant_id = $1', [casa.t]), await q('select 1 from pacote_pergunta where tenant_id = $1', [casa.t])]).toEqual([[], []]);
    });

    it('a pergunta chega à loja uma vez, e a resposta aparece na página, sem o nome de quem respondeu', async () => {
      const { casa, quem: [rita, paulo] } = await pequena(['Rita Moraes', 'fiscal'], ['Paulo Siqueira', 'folha']);
      const { sessao } = await abrir(rita);
      const corpo = { chave: randomUUID(), texto: ' Falta a nota\n 1.204? ' };
      const perguntar = (x: unknown) => pagina.perguntar(rita.endereco, sessao, x);
      const r = await perguntar(corpo);
      expect([r.frase, r.pagina.perguntas]).toEqual(['Mandado. A resposta aparece aqui.', [{ texto: 'Falta a nota 1.204?', em: expect.stringMatching(/^2027-01-04T12:/), resposta: null, respondidaEm: null }]]);
      expect(await perguntar(corpo)).toEqual(r);
      await expect(perguntar({ ...corpo, texto: 'Outra coisa' })).rejects.toMatchObject(codigo('CHAVE_USADA'));
      const [naLoja, ...resto] = (await naTela(casa)).perguntas;
      expect([naLoja.nome, naLoja.texto, resto, p.auditou(casa.t, 'pacote_contador_pergunta').length]).toEqual(['Rita Moraes', 'Falta a nota 1.204?', [], 1]);
      await p.loja.responder(casa.paulo, DEZEMBRO, naLoja.id, { versao: 0, texto: 'Está na folha 2.' });
      const aberta = (await pagina.ver(rita.endereco, sessao)) as { pagina: PaginaDoEscritorio };
      expect(aberta.pagina.perguntas).toEqual([{ texto: 'Falta a nota 1.204?', em: expect.any(String), resposta: 'Está na folha 2.', respondidaEm: expect.stringMatching(/^2027-01-04T12:/) }]);
      // Quem não perguntou não vê a conversa da outra.
      expect((await abrir(paulo)).pagina.perguntas).toEqual([]);

      for (const texto of ['', ' \n ', 'x']) await expect(perguntar({ chave: randomUUID(), texto })).rejects.toMatchObject(codigo('SEM_TEXTO'));
      for (const torto of [{ texto: 'Oi, falta algo' }, { chave: '1', texto: 'Oi' }, { chave: randomUUID(), texto: 'x'.repeat(1001) }, { chave: randomUUID(), texto: 'Oi', para: 'todos' }])
        await expect(perguntar(torto)).rejects.toBeInstanceOf(BadRequestException);
      await q(
        `insert into pacote_pergunta (tenant_id, mes_id, pessoa_id, envio_id, chave, texto) select tenant_id, mes_id, pessoa_id, envio_id, gen_random_uuid(), 'E mais isto' from pacote_pergunta, generate_series(1, 19)
          where tenant_id = $1`, [casa.t]);
      await expect(perguntar({ chave: randomUUID(), texto: 'A de número 21' })).rejects.toMatchObject(codigo('MUITAS_PERGUNTAS'));
    });
  });

  it('nem o endereço, nem a sessão, nem o código ficam na trilha, na auditoria, no log ou em claro no banco', async () => {
    const trilha = await q('select acao, detalhe from pacote_evento', []);
    expect(new Set(trilha.map((x) => x.acao))).toEqual(new Set(['mandado', 'abriu', 'link_parou', 'pediu_outro_link', 'outro_link', 'recebido', 'pergunta', 'respondida', 'pessoa_saiu', 'pessoa_nova', 'contato_mudou']));
    expect(new Set(trilha.filter((x) => x.acao === 'abriu').map((x) => Object.keys(x.detalhe).join()))).toEqual(new Set(['vez']));
    const banco = await q(`select to_jsonb(v) - 'id' as v from pacote_envio v union all select to_jsonb(a) - 'id' from pacote_abertura a union all select to_jsonb(r) from pacote_recado r`, []);
    const tudo = [p.auditados, trilha, logs, banco];
    const [cru, semIds] = [JSON.stringify(tudo), semSorteio([p.auditados, trilha, logs])];
    expect([abertos.size > 20, codigos.size > 20]).toEqual([true, true]);
    for (const x of abertos) expect(cru.includes(x)).toBe(false);
    for (const x of codigos) expect(semIds.includes(x)).toBe(false);
  });

  it('desligado, nenhuma destas portas lê o banco', async () => {
    const { casa, quem: [rita] } = await pequena(['Rita Moraes', 'tudo']);
    const { sessao } = await abrir(rita);
    delete process.env.PACOTE_DO_CONTADOR;
    const [lido, transacao] = [jest.spyOn(p.db, 'execute'), jest.spyOn(p.db, 'transaction')];
    try {
      for (const porta of [
        () => pagina.ver(rita.endereco, sessao), () => pagina.codigo(rita.endereco), () => pagina.abrir(rita.endereco, { codigo: '123456' }), () => pagina.pedirOutro(rita.endereco),
        () => pagina.recebi(rita.endereco, sessao), () => pagina.perguntar(rita.endereco, sessao, { chave: randomUUID(), texto: 'Oi' }), () => pagina.arquivo(rita.endereco, sessao, randomUUID()),
        () => pagina.tudo(rita.endereco, sessao), () => pagina.comoOContadorVe(casa.paulo, DEZEMBRO, rita.id),
      ]) await expect(porta()).rejects.toMatchObject(codigo('PACOTE_INDISPONIVEL'));
      expect([lido.mock.calls.length, transacao.mock.calls.length]).toEqual([0, 0]);
    } finally {
      process.env.PACOTE_DO_CONTADOR = '1';
      lido.mockRestore();
      transacao.mockRestore();
    }
  });
});
