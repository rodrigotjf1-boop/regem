import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { codigo, URL_PG } from '../conciliacao/conciliacao-pg.teste-spec';
import type { PapelNovo } from './pacote-avulso.service';
import { bytesDe, montarPacote, type CasaDoPacote } from './pacote-banco.teste-spec';
import { abrirArquivoDoPapel, fecharArquivo, resumoDosBytes } from './pacote.arquivo-do-papel';
import { enderecoDe, resumoDe } from './pacote.link';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O papel que vai ao escritório fora do pacote do mês, contra o Postgres e com os serviços de verdade: mandar, abrir, confirmar, trocar, cancelar e o que nunca fica
// escrito. Só o Resend e o WhatsApp são de mentira. O papel daqui é inventado: o serviço não sabe do que ele fala.
//
// O que a página recebe em cada momento fica em `frontend/roteiros/papel-avulso-respostas.json` (ERR-1919), e é dele que saem o roteiro da tela e o `check:pacote-contador`.
// Para gravar de novo, esta spec inteira com GRAVAR_RESPOSTAS=1 e TEST_PG_URL.

const comBanco = URL_PG ? describe : describe.skip;
jest.setTimeout(240_000);

type Pessoa = { id: string; email: string; whatsapp: string };
const SAIU = { saiu: true, frase: null, oi: null };
const MARINA = { id: null, nome: 'Marina Alves', perfil: 'gerente' };
const AMANHA = '2027-01-05';
const SEGREDO = { titulo: 'O assunto que ninguém pode ler antes do código', texto: 'Quem: Sofia Prado\nOnde: na cozinha' };
const outroCodigo = (c: string): string => String((Number(c) + 1) % 1_000_000).padStart(6, '0');
const recusaDe = (pedido: Promise<unknown>): Promise<any> => pedido.then(() => null, (e: any) => e.response);

comBanco('o papel avulso (Postgres)', () => {
  const p = montarPacote('pacote_avulso');
  const { q, avulso, correio, portaDaPagina: pagina } = p;
  const logs: string[] = [];
  /** O que a spec viu passar e não pode ficar escrito em lugar nenhum. */
  const passaram = new Set<string>();
  const um = async (texto: string, ...params: unknown[]): Promise<any> => (await q(texto, params))[0];

  const papel = (pessoas: Pessoa[], x: Partial<PapelNovo> = {}): PapelNovo => ({ que: 'acidente', deId: randomUUID(), ...SEGREDO, ate: AMANHA, pessoas: pessoas.map((y) => y.id), chave: randomUUID(), ...x });
  /** Como a área que manda faz: na transação dela e, depois do commit, o e-mail. */
  const mandar = async (casa: CasaDoPacote, d: PapelNovo): Promise<string[]> => {
    const r = await p.db.transaction((tx) => avulso.mandar(tx, casa.t, MARINA, d));
    await avulso.levar(r.recados);
    return r.ids;
  };
  const cancelar = async (casa: CasaDoPacote, deId: string): Promise<void> => avulso.levar(await p.db.transaction((tx) => avulso.cancelar(tx, casa.t, 'acidente', deId)));
  const lembrar = async (casa: CasaDoPacote, deId: string, marca = 'hoje'): Promise<void> => avulso.levar(await p.db.transaction((tx) => avulso.lembrar(tx, casa.t, 'acidente', deId, marca)));
  const doCaso = async (casa: CasaDoPacote, deId: string) => (await avulso.doCaso(p.db, casa.t, 'acidente', [deId])).get(deId)!;
  const endereco = (x: Pessoa): string => {
    const e = correio.enderecoPara(x.email);
    passaram.add(e);
    return e;
  };
  const pedirCodigo = async (x: Pessoa, onde: string): Promise<string> => {
    await q(`update pacote_avulso set codigo_pedido_em = codigo_pedido_em - interval '61 seconds' where link_hash = $1`, [resumoDe(onde)]);
    expect(await pagina.codigo(onde)).toEqual(SAIU);
    const c = correio.codigoPara(x.whatsapp);
    passaram.add(c);
    return c;
  };
  const abrir = async (x: Pessoa, onde: string): Promise<any> => {
    const r = await pagina.abrir(onde, { codigo: await pedirCodigo(x, onde) });
    passaram.add(r.sessao);
    return r;
  };
  /** Uma empresa com alguém na folha e um papel já mandado. */
  const comPapel = async (x: Partial<PapelNovo> = {}) => {
    const casa = await p.novaEmpresa();
    const paulo = await casa.recebe('Paulo Siqueira', 'folha');
    const d = papel([paulo], x);
    const [id] = await mandar(casa, d);
    return { casa, paulo, d, id, onde: endereco(paulo) };
  };

  beforeAll(async () => {
    for (const nivel of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((...a: unknown[]) => void logs.push(JSON.stringify(a)));
    await p.subir();
  });
  afterAll(async () => {
    await p.descer();
    jest.restoreAllMocks();
  });
  beforeEach(() => correio.limpar());

  describe('mandar', () => {
    it('vai a quem cuida da folha ou de tudo, com o contato conferido; a tela diz quem e, sem ninguém, o que falta', async () => {
      const casa = await p.novaEmpresa();
      expect(await avulso.paraQuem(casa.t, 'acidente')).toEqual({ pessoas: [], impede: { code: 'SEM_QUEM_RECEBA', frase: 'Falta escolher quem recebe no escritório do contador.' } });
      await casa.recebe('Rita Moraes', 'fiscal');
      expect((await avulso.paraQuem(casa.t, 'acidente')).impede!.frase).toBe('Ninguém da lista cuida da folha no escritório do contador.');
      const ivo = await casa.recebe('Ivo Braga', 'tudo');
      await q('update pacote_pessoa set confirmado_em = null where id = $1', [ivo.id]);
      expect((await avulso.paraQuem(casa.t, 'acidente')).impede!.frase).toBe('Ivo ainda não confirmou o contato. O papel vai quando os dois códigos forem digitados.');
      const paulo = await casa.recebe('Paulo Siqueira', 'folha');
      expect(await avulso.paraQuem(casa.t, 'acidente')).toEqual({ pessoas: [{ id: paulo.id, nome: 'Paulo Siqueira' }], impede: null });

      await casa.semWhatsapp();
      expect((await avulso.paraQuem(casa.t, 'acidente')).impede!.code).toBe('SEM_WHATSAPP');
      process.env.PACOTE_DO_CONTADOR = '0';
      try {
        expect(await avulso.paraQuem(casa.t, 'acidente')).toEqual({ pessoas: [], impede: { code: 'PACOTE_INDISPONIVEL', frase: 'O envio ao contador pelo Regem ainda não está ligado.' } });
        await expect(mandar(casa, papel([paulo]))).rejects.toMatchObject(codigo('PACOTE_INDISPONIVEL'));
      } finally {
        process.env.PACOTE_DO_CONTADOR = '1';
      }
    });

    it('um e-mail por pessoa, que não diz o assunto nem de quem é; e a loja só lê "mandado" com a entrega registrada', async () => {
      const casa = await p.novaEmpresa();
      const [paulo, ivo] = [await casa.recebe('Paulo Siqueira', 'folha'), await casa.recebe('Ivo Braga', 'tudo')];
      const d = papel([ivo, paulo]);
      const r = await p.db.transaction((tx) => avulso.mandar(tx, casa.t, MARINA, d));
      expect([correio.emails, (await doCaso(casa, d.deId)).map((x) => [x.nome, x.situacao, x.frase, x.mandadoEm]).sort()]).toEqual([
        [], [['Ivo Braga', 'saindo', 'O e-mail está saindo.', null], ['Paulo Siqueira', 'saindo', 'O e-mail está saindo.', null]],
      ]);
      await avulso.levar(r.recados);
      expect(correio.emails.map((e) => [e.para, e.assunto]).sort()).toEqual([[ivo.email, 'Rede de Teste mandou um papel com prazo'], [paulo.email, 'Rede de Teste mandou um papel com prazo']].sort());
      for (const e of correio.emails) expect([e.assunto, e.html, e.texto].join(' ')).not.toMatch(/assunto que ninguém|Sofia|cozinha/);
      expect(await doCaso(casa, d.deId)).toEqual(
        expect.arrayContaining([paulo, ivo].map((x) => expect.objectContaining({
          pessoaId: x.id, situacao: 'mandado', frase: null, mandadoEm: expect.stringMatching(/^2027-01-04T12:00/), porNome: 'Marina Alves', valeAte: '2027-01-11', vale: true, parado: null,
          abriuEm: null, recebeuEm: null, pediuOutroEm: null,
        }))),
      );
      expect(await avulso.oQueFoi(p.db, casa.t, 'acidente', d.deId, r.ids[0])).toEqual(SEGREDO);
    });

    it('dois toques juntos mandam uma vez; o mesmo toque com outro texto é recusado; e a lista que mudou se confere de novo', async () => {
      const casa = await p.novaEmpresa();
      const paulo = await casa.recebe('Paulo Siqueira', 'folha');
      const d = papel([paulo]);
      const L = await p.cruzar((c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pacote:${casa.t}`]), [() => mandar(casa, d), () => mandar(casa, d)]);
      expect([L[0], correio.emails.length, (await doCaso(casa, d.deId)).length]).toEqual([L[1], 1, 1]);
      for (const x of [{ texto: 'Outro texto' }, { titulo: 'Outro título' }, { ate: null }, { deId: randomUUID() }, { pessoas: [] }])
        await expect(mandar(casa, { ...d, ...x })).rejects.toMatchObject(codigo('CHAVE_USADA'));
      const ivo = await casa.recebe('Ivo Braga', 'tudo');
      const mudou = await recusaDe(mandar(casa, { ...d, chave: randomUUID() }));
      expect([mudou.code, mudou.details.pessoas.map((x: any) => x.id)]).toEqual(['QUEM_RECEBE_MUDOU', [paulo.id, ivo.id]]);
      await expect(mandar(casa, papel([paulo, ivo], { texto: ' \n ' }))).rejects.toMatchObject(codigo('SEM_TEXTO'));
      expect([correio.emails.length, (await doCaso(casa, d.deId)).length]).toEqual([1, 1]);
    });

    it('o link vale pelo menos até o prazo do papel; o e-mail que não saiu espera a rotina, e a loja lê por quê', async () => {
      const casa = await p.novaEmpresa();
      const paulo = await casa.recebe('Paulo Siqueira', 'folha');
      const longe = papel([paulo], { ate: '2027-01-20' });
      correio.proximos.email.push(500);
      await mandar(casa, longe);
      expect((await doCaso(casa, longe.deId))[0]).toMatchObject({ situacao: 'saindo', frase: 'O e-mail ainda não saiu. O Regem tenta de novo sozinho.', mandadoEm: null, valeAte: '2027-01-20' });
      await q(`update pacote_recado set proxima_em = clock_timestamp() where tenant_id = $1`, [casa.t]);
      await p.recados.levarOsQueFicaram(10, casa.t);
      expect([correio.emails.length, (await doCaso(casa, longe.deId))[0].situacao]).toEqual([1, 'mandado']);
      expect((await doCaso(casa, (await comPapel({ ate: null })).d.deId))).toEqual([]);
    });

    it('mandar de novo troca o link: o anterior não abre mais e leva ao mais novo', async () => {
      const { casa, paulo, d, onde } = await comPapel();
      const velha = await abrir(paulo, onde);
      const novo = { ...d, texto: 'Quem: Sofia Prado\nOnde: na chapa', chave: randomUUID() };
      await mandar(casa, novo);
      expect(correio.doEmail(paulo.email).texto).toContain('Este link vale no lugar do anterior, que não abre mais.');
      expect(await pagina.ver(onde, velha.sessao)).toMatchObject({ tipo: 'avulso', estado: 'trocado', texto: expect.stringMatching(/^O mais novo foi para o seu e-mail em segunda, 04\/01/), outro: { pode: false } });
      await expect(pagina.recebi(onde, velha.sessao)).rejects.toMatchObject(codigo('SESSAO_VENCIDA'));
      expect((await abrir(paulo, endereco(paulo))).papel.texto).toBe('Quem: Sofia Prado\nOnde: na chapa');
      expect((await doCaso(casa, d.deId)).map((x) => [x.vale, x.parado])).toEqual([[true, null], [false, 'outro']]);
    });
  });

  describe('a página', () => {
    it('ler o endereço não tem efeito; o código abre uma vez, a sessão abre de novo, e o "Recebi" chega à loja', async () => {
      const { casa, paulo, d, onde } = await comPapel();
      const fechada = await pagina.ver(onde);
      expect(fechada).toEqual({
        tipo: 'avulso', estado: 'codigo', empresa: 'Rede de Teste', topo: 'Um papel para Paulo Siqueira · vale até segunda, 11/01', titulo: 'Digite o código',
        texto: `Ele vai para o seu WhatsApp, de final ${paulo.whatsapp.slice(-2)}, e vale por 10 minutos.`, final: paulo.whatsapp.slice(-2), outro: { pode: false, feito: false },
      });
      expect([await pagina.ver(onde, 'x'.repeat(43)), correio.whatsapps]).toEqual([fechada, []]);
      const c = await pedirCodigo(paulo, onde);
      expect(correio.doWhatsapp(paulo.whatsapp).texto).toBe(`${c} é o código para abrir o papel que Rede de Teste mandou. Ele vale por 10 minutos. Se não foi você que pediu, ignore: a página não abre sem ele.`);
      await expect(pagina.codigo(onde)).rejects.toMatchObject(codigo('ESPERE'));
      const aberta: any = await pagina.abrir(onde, { codigo: `${c.slice(0, 3)} ${c.slice(3)}` });
      passaram.add(aberta.sessao);
      expect(aberta.papel).toEqual({
        empresa: 'Rede de Teste', topo: 'Um papel para Paulo Siqueira · vale até segunda, 11/01', valeAte: '2027-01-11', ...SEGREDO, arquivo: null, mandado: 'Mandado por Marina Alves em segunda, 04/01, às 09:00.',
        faixas: [{ tom: 'aviso', titulo: 'Precisa ser resolvido até terça, 05/01', texto: null }], recibo: { rotulo: 'Recebi', confirmouEm: null },
      });
      expect(await pagina.ver(onde, aberta.sessao)).toEqual({ tipo: 'avulso', estado: 'aberta', papel: aberta.papel });
      await expect(pagina.abrir(onde, { codigo: c })).rejects.toMatchObject(codigo('SEM_CODIGO'));

      const L: any[] = await Promise.all([pagina.recebi(onde, aberta.sessao), pagina.recebi(onde, aberta.sessao)]);
      for (const r of L) expect([r.frase, r.papel.recibo.rotulo, r.papel.faixas[1].titulo]).toEqual(['Anotado. A loja já sabe que o papel chegou.', null, 'Você confirmou o recebimento']);
      expect((await doCaso(casa, d.deId))[0]).toMatchObject({ abriuEm: expect.any(String), recebeuEm: L[0].papel.recibo.confirmouEm });
      // Na auditoria da empresa, só que um papel foi recebido: nem de quem, nem do que ele fala.
      const naAuditoria = p.auditou(casa.t, 'pacote_contador_papel');
      expect(naAuditoria.map((a: any) => a.detalhe)).toEqual([{ o_que: 'recebido' }]);
      expect(JSON.stringify(naAuditoria)).not.toMatch(/acidente|Sofia|Paulo/i);
    });

    it('a sessão nova fecha a de antes, e o que não é deste papel não existe por este endereço', async () => {
      const { paulo, onde } = await comPapel();
      const [primeira, segunda] = [await abrir(paulo, onde), await abrir(paulo, onde)];
      expect([(await pagina.ver(onde, primeira.sessao) as any).estado, (await pagina.ver(onde, segunda.sessao) as any).estado]).toEqual(['codigo', 'aberta']);
      for (const pedido of [
        () => pagina.recebi(onde, primeira.sessao), () => pagina.recebi(onde, undefined), () => pagina.arquivo(onde, primeira.sessao, randomUUID()),
      ]) await expect(pedido()).rejects.toMatchObject(codigo('SESSAO_VENCIDA'));
      for (const pedido of [
        () => pagina.perguntar(onde, segunda.sessao, { chave: randomUUID(), texto: 'Falta algo' }), () => pagina.tudo(onde, segunda.sessao),
      ]) await expect(pedido()).rejects.toMatchObject(codigo('LINK_VENCIDO'));
      await expect(pagina.arquivo(onde, segunda.sessao, randomUUID())).rejects.toMatchObject(codigo('ARQUIVO_NAO_ENCONTRADO'));
    });

    it('cinco códigos errados param o link; a pessoa pede outro uma vez, e a loja vê os dois', async () => {
      const { casa, paulo, d, onde } = await comPapel();
      const c = await pedirCodigo(paulo, onde);
      for (const restam of [4, 3, 2, 1]) expect(await recusaDe(pagina.abrir(onde, { codigo: outroCodigo(c) }))).toMatchObject({ code: 'CODIGO_ERRADO', details: { restam } });
      await expect(pagina.abrir(onde, { codigo: outroCodigo(c) })).rejects.toMatchObject(codigo('CODIGO_PARADO', { restam: 0 }));
      expect(await recusaDe(pagina.abrir(onde, { codigo: c }))).toMatchObject({ code: 'LINK_NAO_ABRE', details: { link: { estado: 'parou', outro: { pode: true, feito: false } } } });
      await Promise.all([pagina.pedirOutro(onde), pagina.pedirOutro(onde)]);
      expect(await pagina.ver(onde)).toMatchObject({ estado: 'parou', outro: { pode: true, feito: true }, texto: expect.stringContaining('O seu pedido já está com a loja') });
      expect((await doCaso(casa, d.deId))[0]).toMatchObject({ vale: false, parado: 'erros', pediuOutroEm: expect.any(String) });
      expect(p.auditou(casa.t, 'pacote_contador_papel').map((a: any) => a.detalhe.o_que)).toEqual(['parou', 'pediu_outro']);
      await mandar(casa, { ...d, chave: randomUUID() });
      expect(await pagina.ver(onde)).toMatchObject({ estado: 'trocado', outro: { pode: false } });
    });

    it('palpites ao mesmo tempo não passam do teto, e o código certo tocado duas vezes abre uma', async () => {
      const { paulo, onde } = await comPapel();
      const certo = await pedirCodigo(paulo, onde);
      const abriram = (await Promise.all([1, 2].map(() => pagina.abrir(onde, { codigo: certo }).then((r) => r.sessao, (e: any) => e.response.code)))) as string[];
      expect(abriram.filter((x) => x === 'SEM_CODIGO')).toHaveLength(1);
      abriram.forEach((x) => passaram.add(x));
      expect(await um('select aberturas, erros from pacote_avulso where link_hash = $1', resumoDe(onde))).toEqual({ aberturas: 1, erros: 0 });
      const c = await pedirCodigo(paulo, onde);
      const L = await Promise.all(Array.from({ length: 8 }, () => recusaDe(pagina.abrir(onde, { codigo: outroCodigo(c) }))));
      expect(L.filter((r) => r.code === 'CODIGO_ERRADO')).toHaveLength(4);
      expect(await um('select erros, parado_porque as parado from pacote_avulso where link_hash = $1', resumoDe(onde))).toEqual({ erros: 5, parado: 'erros' });
    });

    it('o vencido e o aberto dez vezes não abrem; e o código que não saiu não faz esperar', async () => {
      const { casa, paulo, onde } = await comPapel();
      correio.proximos.whatsapp.push(new Error('número inválido'));
      expect(await pagina.codigo(onde)).toMatchObject({ saiu: false });
      expect(await pagina.codigo(onde)).toEqual(SAIU);
      passaram.add(correio.codigoPara(paulo.whatsapp));
      await q('update pacote_avulso set aberturas = 10 where tenant_id = $1', [casa.t]);
      expect(await pagina.ver(onde)).toMatchObject({ estado: 'esgotou', titulo: 'Este link já foi aberto 10 vezes' });
      await q(`update pacote_avulso set aberturas = 0, vence_em = clock_timestamp() - interval '1 second' where tenant_id = $1`, [casa.t]);
      expect(await pagina.ver(onde)).toMatchObject({ estado: 'venceu' });
      await expect(pagina.codigo(onde)).rejects.toMatchObject(codigo('LINK_NAO_ABRE'));
    });

    it('não abre com quem saiu da lista, deixou de cuidar da folha ou trocou o contato, nem com a empresa que fechou', async () => {
      const { casa, paulo, d, onde } = await comPapel();
      const { sessao } = await abrir(paulo, onde);
      const fechou = async (muda: string, volta: string, id = paulo.id) => {
        await q(muda, [id]);
        const [r, vale] = [await recusaDe(pagina.ver(onde, sessao)), (await doCaso(casa, d.deId))[0].vale];
        await q(volta, [id]);
        return [r?.code, vale];
      };
      expect([
        await fechou(`update pacote_pessoa set cuida = 'fiscal' where id = $1`, `update pacote_pessoa set cuida = 'folha' where id = $1`),
        await fechou('update pacote_pessoa set confirmado_em = null where id = $1', `update pacote_pessoa set confirmado_em = '2026-11-24' where id = $1`),
        // O contato novo, conferido depois do envio.
        await fechou(`update pacote_pessoa set confirmado_em = '2027-01-04T15:00:00Z' where id = $1`, `update pacote_pessoa set confirmado_em = '2026-11-24' where id = $1`),
      ]).toEqual([['LINK_VENCIDO', false], ['LINK_VENCIDO', false], ['LINK_VENCIDO', false]]);
      await q('update empresa set deleted_at = now() where id = $1', [casa.t]);
      expect((await recusaDe(pagina.ver(onde, sessao))).code).toBe('LINK_VENCIDO');
      await q('update empresa set deleted_at = null where id = $1', [casa.t]);
      expect((await pagina.ver(onde, sessao) as any).estado).toBe('aberta');
    });
  });

  describe('com um arquivo junto', () => {
    const PECAS = [{ nome: 'Para o fiscal/Temperaturas.xlsx', bytes: 3, sha256: 'a'.repeat(64) }];
    const MIOLO = Buffer.from('o miolo do arquivo que ninguém pode ler no banco');
    const arquivo = (miolo = MIOLO) => fecharArquivo({ nome: 'Pasta.zip', mime: 'application/zip', pecas: PECAS }, miolo)!;
    const guardado = (casa: CasaDoPacote) => um('select id, nome, mime, bytes, sha256, itens, conteudo, apagado_em from pacote_avulso_arquivo where tenant_id = $1', casa.t);

    it('a página mostra o nome e o tamanho, só baixa com a sessão, e o banco guarda cifrado; o e-mail não diz que há arquivo', async () => {
      const { casa, paulo, d, onde } = await comPapel({ arquivo: arquivo() });
      expect(correio.emails.map((e) => e.texto).join()).not.toMatch(/arquivo|Pasta|zip/i);
      const { sessao, papel: aberto } = await abrir(paulo, onde);
      const g = await guardado(casa);
      expect(aberto.arquivo).toEqual({ id: g.id, nome: 'Pasta.zip', bytes: MIOLO.length });
      const { baixa, soltar } = await pagina.arquivo(onde, sessao, g.id);
      soltar();
      expect([baixa.nome, baixa.mime, (await bytesDe(baixa)).equals(MIOLO)]).toEqual(['Pasta.zip', 'application/zip', true]);
      await expect(pagina.arquivo(onde, undefined, g.id)).rejects.toMatchObject(codigo('SESSAO_VENCIDA'));
      expect([g.bytes, g.sha256, g.itens, g.conteudo.toString('utf8').startsWith('v'), g.conteudo.includes('ninguém')]).toEqual([MIOLO.length, resumoDosBytes(MIOLO), PECAS, true, false]);
      // O mesmo toque com outro arquivo é outro papel.
      await expect(mandar(casa, { ...d, arquivo: arquivo(Buffer.from('outro')) })).rejects.toMatchObject(codigo('CHAVE_USADA'));
      expect(await mandar(casa, { ...d, arquivo: arquivo() })).toHaveLength(1);
      expect((await q('select 1 from pacote_avulso_arquivo where tenant_id = $1', [casa.t])).length).toBe(1);
    });

    it('o arquivo de um papel não sai pelo endereço de outro, nem de outra empresa', async () => {
      const [a, b] = [await comPapel({ arquivo: arquivo() }), await comPapel({ arquivo: arquivo() })];
      const { sessao } = await abrir(b.paulo, b.onde);
      await expect(pagina.arquivo(b.onde, sessao, (await guardado(a.casa)).id)).rejects.toMatchObject(codigo('ARQUIVO_NAO_ENCONTRADO'));
      expect(await abrirArquivoDoPapel(p.db, b.casa.t, (await guardado(a.casa)).id)).toBeNull();
    });

    it('o conteúdo sai do banco quando nenhum link vale mais; o nome, o tamanho e os resumos ficam', async () => {
      const { casa, d } = await comPapel({ arquivo: arquivo() });
      expect([(await p.dia.umaVolta(casa.t)).papeis, !!(await guardado(casa)).conteudo]).toEqual([0, true]);
      await q(`update pacote_avulso set vence_em = clock_timestamp() - interval '1 second' where de_id = $1`, [d.deId]);
      process.env.PACOTE_DO_CONTADOR = '0'; // o prazo do que já foi guardado não depende da chave
      try {
        expect([(await p.dia.umaVolta(casa.t)).papeis, (await p.dia.umaVolta(casa.t)).papeis]).toEqual([1, 0]);
      } finally {
        process.env.PACOTE_DO_CONTADOR = '1';
      }
      expect(await guardado(casa)).toMatchObject({ nome: 'Pasta.zip', bytes: MIOLO.length, sha256: resumoDosBytes(MIOLO), itens: PECAS, conteudo: null, apagado_em: expect.any(String) });
    });

    it('o que não cabe não vai', () => {
      expect(fecharArquivo({ nome: 'x.zip', mime: 'application/zip', pecas: [] }, Buffer.alloc(41 * 1024 * 1024))).toBeNull();
      expect(fecharArquivo({ nome: 'x.zip', mime: 'application/zip', pecas: [] }, Buffer.alloc(32 * 1024 * 1024))).toBeNull();
    });
  });

  describe('para o advogado', () => {
    const REIS = { escritorio: 'Dr. Reis', email: 'Reis@Exemplo.test', whatsapp: '5511955550142' };
    const advogado = (casa: CasaDoPacote, x: Partial<Record<keyof typeof REIS, string | null>> = {}) => {
      const a = { ...REIS, ...x };
      return q(`insert into advogado (tenant_id, escritorio, whatsapp, email) values ($1, $2, $3, $4) on conflict (tenant_id) do update set escritorio = $2, whatsapp = $3, email = $4`, [casa.t, a.escritorio, a.whatsapp, a.email]);
    };
    const paraEle = async (casa: CasaDoPacote): Promise<any> => (await avulso.paraQuem(casa.t, 'fiscalizacao', 'advogado')).pessoas[0];
    const comAdvogado = async () => {
      const casa = await p.novaEmpresa();
      await casa.recebe('Rita Moraes', 'fiscal');
      await advogado(casa);
      const d = papel([await paraEle(casa)], { que: 'fiscalizacao', para: 'advogado', arquivo: fecharArquivo({ nome: 'Pasta.zip', mime: 'application/zip', pecas: [] }, Buffer.from('zip')) });
      const [id] = await mandar(casa, d);
      return { casa, d, id };
    };
    const ELE = { id: '', email: REIS.email, whatsapp: REIS.whatsapp };

    it('vai pelo e-mail e pelo WhatsApp do cadastro, e só a ele; sem um dos dois, a tela diz qual falta', async () => {
      const casa = await p.novaEmpresa();
      const impede = async () => (await avulso.paraQuem(casa.t, 'fiscalizacao', 'advogado')).impede;
      expect(await impede()).toEqual({ code: 'SEM_ADVOGADO', frase: 'Falta o contato do advogado. Ele se escreve em Vencimentos › Caixas do governo › Ajustes.' });
      await advogado(casa, { email: null });
      expect((await impede())!.frase).toBe('Falta o e-mail do advogado. O link vai por e-mail, e o código que o abre, pelo WhatsApp. Ele se escreve em Vencimentos › Caixas do governo › Ajustes.');

      const de = await comAdvogado();
      expect(correio.emails.map((e) => [e.para.toLowerCase(), e.assunto, e.texto.split('.')[0]])).toEqual([[REIS.email.toLowerCase(), 'Rede de Teste mandou um papel com prazo', 'Olá, Dr']]);
      expect(correio.emails[0].texto).toContain('Olá, Dr. Reis. Rede de Teste mandou um papel para você.');
      expect((await avulso.doCaso(p.db, de.casa.t, 'fiscalizacao', [de.d.deId])).get(de.d.deId)).toEqual([
        expect.objectContaining({ id: de.id, pessoaId: null, nome: 'Dr. Reis', situacao: 'mandado', vale: true, abriuEm: null }),
      ]);
      expect(await q('select 1 from pacote_recado where tenant_id = $1', [de.casa.t])).toEqual([]);
    });

    it('abre com o código, baixa, confirma; e o contato trocado fecha o link de antes', async () => {
      const { casa, d } = await comAdvogado();
      const onde = correio.enderecoPara(correio.emails[0].para);
      passaram.add(onde);
      const { sessao, papel: aberto } = await abrir(ELE, onde);
      expect([aberto.topo, aberto.arquivo.nome]).toEqual(['Um papel para Dr. Reis · vale até segunda, 11/01', 'Pasta.zip']);
      expect((await bytesDe((await pagina.arquivo(onde, sessao, aberto.arquivo.id)).baixa)).toString()).toBe('zip');
      await pagina.recebi(onde, sessao);
      const lido = async () => (await avulso.doCaso(p.db, casa.t, 'fiscalizacao', [d.deId])).get(d.deId)![0];
      expect(await lido()).toMatchObject({ vale: true, abriuEm: expect.any(String), recebeuEm: expect.any(String) });
      for (const x of [{ email: 'outro@exemplo.test' }, { whatsapp: '5511955550143' }]) {
        await advogado(casa, x);
        expect([(await recusaDe(pagina.ver(onde, sessao))).code, (await lido()).vale]).toEqual(['LINK_VENCIDO', false]);
      }
      // Só o nome mudou: o contato é o mesmo.
      await advogado(casa, { escritorio: 'Reis Advogados' });
      expect([(await pagina.ver(onde, sessao) as any).papel.topo, (await lido()).vale]).toEqual(['Um papel para Reis Advogados · vale até segunda, 11/01', true]);
    });

    it('dois toques mandam um; o contato que mudou com a tela aberta se confere de novo; e o e-mail que não saiu espera a rotina', async () => {
      const casa = await p.novaEmpresa();
      await advogado(casa);
      const d = papel([await paraEle(casa)], { que: 'fiscalizacao', para: 'advogado' });
      correio.proximos.email.push(500);
      const L = await p.cruzar((c: any) => c.query('select pg_advisory_xact_lock(hashtext($1), 0)', [`pacote:${casa.t}`]), [() => mandar(casa, d), () => mandar(casa, d)]);
      expect([L[0], correio.emails.length]).toEqual([L[1], 0]);
      const lido = async () => (await avulso.doCaso(p.db, casa.t, 'fiscalizacao', [d.deId])).get(d.deId)![0];
      expect(await lido()).toMatchObject({ situacao: 'saindo', frase: 'O e-mail ainda não saiu. O Regem tenta de novo sozinho.' });
      await q('update pacote_recado_de_fora set proxima_em = clock_timestamp() where tenant_id = $1', [casa.t]);
      expect([await p.recados.levarOsQueFicaram(10, casa.t), correio.emails.length, (await lido()).situacao]).toEqual([1, 1, 'mandado']);
      await advogado(casa, { whatsapp: '5511955550143' });
      expect(await recusaDe(mandar(casa, { ...d, chave: randomUUID() }))).toMatchObject({ code: 'QUEM_RECEBE_MUDOU', message: 'O contato do advogado mudou enquanto a tela estava aberta. Confira e mande de novo.' });
    });

    it('o papel desfeito fecha o link dele e avisa por e-mail; o mesmo papel da contadora não é dele', async () => {
      const { casa, d } = await comAdvogado();
      const onde = correio.enderecoPara(correio.emails[0].para);
      expect([(await avulso.doCaso(p.db, casa.t, 'fiscalizacao_trabalho', [d.deId])).get(d.deId), (await avulso.paraQuem(casa.t, 'fiscalizacao')).pessoas.map((x) => x.nome)]).toEqual([[], ['Rita Moraes']]);
      correio.limpar();
      await avulso.levar(await p.db.transaction((tx) => avulso.cancelar(tx, casa.t, 'fiscalizacao', d.deId)));
      expect(correio.emails.map((e) => e.assunto)).toEqual(['Rede de Teste cancelou o papel que mandou']);
      expect(await pagina.ver(onde)).toMatchObject({ estado: 'desfeito' });
    });
  });

  describe('lembrar, cancelar e apagar', () => {
    it('o lembrete sai uma vez por marca, sem dizer o assunto, e não a quem já não recebe', async () => {
      const { casa, paulo, d } = await comPapel();
      correio.limpar();
      await lembrar(casa, d.deId, 'prazo');
      await lembrar(casa, d.deId, 'prazo');
      expect(correio.emails.map((e) => [e.para, e.assunto])).toEqual([[paulo.email, 'Rede de Teste espera a sua resposta']]);
      expect(correio.emails[0].texto).toContain('sobre o papel que mandou em segunda, 04/01, às 09:00. Ele precisa ser resolvido até terça, 05/01.');
      expect(correio.emails[0].texto).not.toMatch(/Sofia|cozinha|assunto que/);
      await q(`update pacote_pessoa set cuida = 'fiscal' where id = $1`, [paulo.id]);
      await lembrar(casa, d.deId, 'depois');
      expect(correio.emails).toHaveLength(1);
    });

    it('o caso desfeito fecha todos os links e avisa quem já recebeu; o que ainda não tinha saído não sai', async () => {
      const { casa, paulo, d, onde } = await comPapel();
      const { sessao } = await abrir(paulo, onde);
      await mandar(casa, { ...d, chave: randomUUID() });
      correio.limpar();
      await cancelar(casa, d.deId);
      await cancelar(casa, d.deId);
      expect(correio.emails.map((e) => [e.para, e.assunto])).toEqual([[paulo.email, 'Rede de Teste cancelou o papel que mandou']]);
      expect(await pagina.ver(onde, sessao)).toMatchObject({ estado: 'desfeito', titulo: 'A loja cancelou este papel', outro: { pode: false } });
      await expect(pagina.pedirOutro(onde)).rejects.toMatchObject(codigo('AINDA_ABRE'));
      expect((await doCaso(casa, d.deId)).map((x) => x.parado)).toEqual(['desfeito', 'desfeito']);

      const outro = papel([paulo]);
      await p.db.transaction((tx) => avulso.mandar(tx, casa.t, MARINA, outro));
      await cancelar(casa, outro.deId);
      await p.recados.levarOsQueFicaram(10, casa.t);
      expect(correio.emails).toHaveLength(1);
      expect((await doCaso(casa, outro.deId))[0]).toMatchObject({ situacao: 'nao_saiu', mandadoEm: null, vale: false });
    });

    it('outra empresa não vê, não lê, não cancela e não apaga; o caso apagado leva o papel e os recados', async () => {
      const { casa, d, id, onde } = await comPapel();
      const vizinha = await p.novaEmpresa();
      expect([await doCaso(vizinha, d.deId), await avulso.oQueFoi(p.db, vizinha.t, 'acidente', d.deId, id), await avulso.oQueFoi(p.db, casa.t, 'acidente', randomUUID(), id)]).toEqual([[], null, null]);
      await cancelar(vizinha, d.deId);
      await lembrar(vizinha, d.deId);
      await avulso.apagar(p.db, vizinha.t, 'acidente', [d.deId]);
      expect((await doCaso(casa, d.deId)).map((x) => x.parado)).toEqual([null]);
      await avulso.apagar(p.db, casa.t, 'acidente', [d.deId]);
      expect([await doCaso(casa, d.deId), await q('select 1 from pacote_recado where tenant_id = $1', [casa.t]), (await recusaDe(pagina.ver(onde))).code]).toEqual([[], [], 'LINK_VENCIDO']);
    });
  });

  it('as respostas que a página do roteiro usa: antes do código, aberta, confirmada e em cada fim do link', async () => {
    const guardar = respostasDoRoteiro('papel-avulso-respostas.json');
    /** A sessão nasce outra a cada vez, e não é da tela: no arquivo vai uma que não abre nada. */
    const guardarAberta = (nome: string, r: any): void => guardar(nome, { ...r, sessao: 'sessao-que-nao-abre-nada' });
    const guardarRecusa = async (nome: string, pedido: Promise<unknown>): Promise<void> => {
      const e: any = await pedido.then(() => null, (x) => x);
      guardar(`recusa · ${nome}`, { status: e.getStatus(), corpo: e.getResponse() });
    };
    const daFicha = {
      titulo: 'Acidente de trabalho para comunicar até 05/01/2027',
      texto: [
        'Acidente de trabalho para comunicar até terça, 05/01.', '', 'Pessoa: Sofia Prado, auxiliar de cozinha, Loja Centro', 'Quando: segunda, 04/01, às 08:20', 'Onde: na cozinha', 'Quem viu: não sei', '',
        'Por favor, mande o número da comunicação quando sair.',
      ].join('\n'),
    };

    const { casa, paulo, d, onde } = await comPapel(daFicha);
    guardar('papel · código', await pagina.ver(onde));
    guardar('papel · código a caminho', await pagina.codigo(onde));
    await guardarRecusa('outro código cedo', pagina.codigo(onde));
    const certo = correio.codigoPara(paulo.whatsapp);
    passaram.add(certo);
    await guardarRecusa('código errado', pagina.abrir(onde, { codigo: outroCodigo(certo) }));
    const aberta: any = await pagina.abrir(onde, { codigo: certo });
    passaram.add(aberta.sessao);
    guardarAberta('papel · aberta', aberta);
    guardar('papel · de volta', await pagina.ver(onde, aberta.sessao));
    guardar('papel · recebi', await pagina.recebi(onde, aberta.sessao));
    await guardarRecusa('sessão vencida', pagina.recebi(onde, 'x'.repeat(43)));
    await mandar(casa, { ...d, chave: randomUUID() });
    guardar('papel · trocado', await pagina.ver(onde));
    await cancelar(casa, d.deId);
    guardar('papel · desfeito', await pagina.ver(onde, aberta.sessao));

    // Sem prazo, e com o que parece página dentro do texto: vai como a loja escreveu, e quem mostra só como texto é a tela.
    const comMarcas = await comPapel({ titulo: 'Leia <b>antes</b> de responder', texto: 'Olá <img src=x onerror="document.title=\'entrou\'">\n<a href="https://exemplo.invalid">toque aqui</a>\n\nFim.', ate: null });
    guardarAberta('papel · aberta · com marcas', await abrir(comMarcas.paulo, comMarcas.onde));

    const comArquivo = await comPapel({
      ...daFicha, titulo: 'Pasta para responder ao Procon', arquivo: fecharArquivo({ nome: 'Pasta do Procon, Loja Centro.zip', mime: 'application/zip', pecas: [] }, Buffer.alloc(1_310_720)),
    });
    guardarAberta('papel · aberta · com arquivo', await abrir(comArquivo.paulo, comArquivo.onde));

    const parou = await comPapel(daFicha);
    const c = await pedirCodigo(parou.paulo, parou.onde);
    for (let i = 0; i < 4; i++) await recusaDe(pagina.abrir(parou.onde, { codigo: outroCodigo(c) }));
    await guardarRecusa('o código parou o link', pagina.abrir(parou.onde, { codigo: outroCodigo(c) }));
    await guardarRecusa('o link não abre mais', pagina.codigo(parou.onde));
    guardar('papel · parou', await pagina.ver(parou.onde));

    const fim = await comPapel(daFicha);
    await q('update pacote_avulso set aberturas = 10 where tenant_id = $1', [fim.casa.t]);
    guardar('papel · esgotou', await pagina.ver(fim.onde));
    await q(`update pacote_avulso set aberturas = 0, vence_em = clock_timestamp() - interval '1 second' where tenant_id = $1`, [fim.casa.t]);
    guardar('papel · venceu', await pagina.ver(fim.onde));
    guardar('papel · pediu outro link', await pagina.pedirOutro(fim.onde));
    guardar('papel · venceu, já pediu', await pagina.ver(fim.onde));
  });

  it('nem o endereço, nem o código, nem a sessão, nem o que o papel diz ficam escritos: nem no banco, nem no log, nem na auditoria', async () => {
    const { casa, paulo, d, onde } = await comPapel();
    await abrir(paulo, onde);
    expect(onde).toBe(enderecoDe((await doCaso(casa, d.deId))[0].id));
    const banco = await q(`select to_jsonb(v) - 'id' as v from pacote_avulso v union all select to_jsonb(r) - 'id' from pacote_recado r`);
    const escrito = [JSON.stringify(banco), logs.join('\n'), JSON.stringify(p.auditados)].join('\n');
    for (const x of passaram) if (x.length > 6) expect(escrito.includes(x)).toBe(false);
    for (const x of ['Sofia Prado', 'na cozinha', SEGREDO.titulo]) expect([x, escrito.includes(x)]).toEqual([x, false]);
    // O código tem só seis números, que podem estar dentro de um id: confere-se a coluna dele.
    const guardados = await q('select codigo_hash as h from pacote_avulso where codigo_hash is not null');
    expect(guardados.every((g: any) => /^[0-9a-f]{64}$/.test(g.h))).toBe(true);
  });
});
