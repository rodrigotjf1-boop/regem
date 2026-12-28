import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import type { AuthUser } from '../../auth/auth-user';
import { cifrar } from '../../common/cifra-segredo';
import { HOJE, LojaDeTeste, PIN, PIN_ERRADO, abrirALoja, celular, codigo, insere, novo } from './a-loja-de-teste.teste-spec';
import { comoPedirOsDados } from './os-ajustes';
import type { PedidoNovo } from './pedidos.service';
import { textoDoCodigo } from './quem-e.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUEM É, com o banco: o código que vai ao telefone do cadastro, o PIN de aprovação de quem apaga e entrega, e os ajustes. Cada teto é provado
// também com os toques chegando juntos.

export function provaDeQuemE(url: () => string): void {
  describe('o código no telefone do cadastro', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());
    afterEach(async () => {
      l.limpar();
      await l.ligarWhatsapp(null);
    });

    /** Um pedido de quem já tem cadastro. */
    const aberto = async (d: Partial<PedidoNovo> = {}) => {
      const telefone = celular();
      const clienteId = await l.cliente('Bruna Teles', telefone);
      return { ...(await l.pedidos.criar(l.paulo, l.CENTRO, novo({ telefone, ...d }), HOJE)), telefone, clienteId };
    };
    const mandar = (id: string, versao = 1, u: AuthUser = l.paulo) => l.quemE.mandar(u, l.CENTRO, id, versao, HOJE);
    const conferir = (id: string, c: string, u: AuthUser = l.marina) => l.quemE.conferir(u, l.CENTRO, id, c, HOJE);
    const ultima = () => l.mandadas[l.mandadas.length - 1];
    const outroQue = (certo: string) => (certo === '999999' ? '999998' : '999999');
    const LINHA = (id: string): [string, unknown[]] => ['select 1 from dados_pedido where id = $1 for update', [id]];
    const tipos = async (id: string) => (await l.eventos(id)).map((e) => e.tipo).slice(2);
    const comoFoi = (r: PromiseSettledResult<any>[]) => r.map((x) => (x.status === 'fulfilled' ? 'ok' : (x.reason?.getResponse?.()?.code ?? String(x.reason)))).sort();
    /** Como se os códigos deste pedido tivessem saído há tanto tempo. */
    const recuar = (id: string, quanto: string) => l.q(`update dados_codigo set criado_em = criado_em - $2::interval, vence_em = vence_em - $2::interval where pedido_id = $1`, [id, quanto]);

    it('sai pela conversa aberta no WhatsApp da loja; sem conversa aberta, pelo caminho do código do cardápio; e nunca entra na caixa de conversas', async () => {
      await l.ligarWhatsapp('cloud');
      const a = await aberto();
      await l.escreveu(a.telefone);
      const r = await mandar(a.id);
      expect(ultima()).toEqual({ via: 'cloud', para: `55${a.telefone}`, texto: textoDoCodigo(ultima().codigo, 'apagar', 'Loja Centro'), codigo: expect.stringMatching(/^[1-9]\d{5}$/) });
      expect(r).toEqual({ saiu: true, telefone: expect.stringMatching(new RegExp(`${a.telefone.slice(-4)}$`)) });
      expect(r.telefone).not.toContain(a.telefone.slice(0, 7));

      // A API oficial, sem a pessoa ter escrito nas últimas 24 horas.
      const b = await aberto({ quer: 'copia' });
      await mandar(b.id);
      expect(ultima()).toMatchObject({ via: 'cardapio', para: `55${b.telefone}` });
      expect(JSON.parse(ultima().texto)).toEqual({ evento: 'otp', finalidade: 'dados', telefone: b.telefone, telefoneWhatsapp: `55${b.telefone}`, codigo: ultima().codigo, loja: 'Loja Centro', tenantId: l.T });

      // A conexão por QR Code, com quem está conversando agora.
      await l.ligarWhatsapp('evolution');
      const c = await aberto();
      await insere(l.pool, 'pre_entrevista', { tenant_id: l.T, unidade_id: l.CENTRO, telefone: c.telefone, passo: 'nome', canal: 'evolution', situacao: 'ativa', expurgo_em: '2028-01-01' });
      await mandar(c.id);
      expect(ultima()).toMatchObject({ via: 'qr', texto: textoDoCodigo(ultima().codigo, 'apagar', 'Loja Centro') });

      expect(await l.q(`select texto from whatsapp_mensagem where tenant_id = $1 and direcao = 'saida'`, [l.T])).toEqual([]);
      const guardado = JSON.stringify(await l.q(`select * from dados_codigo where tenant_id = $1`, [l.T]));
      for (const m of l.mandadas) expect(guardado).not.toContain(m.codigo);
    });

    it('a mensagem diz para que serve e que não se passa a ninguém', () => {
      expect(textoDoCodigo('123456', 'apagar', 'Loja Centro')).toBe(
        '123456 é o seu código para apagar os seus dados na Loja Centro.\n\nDiga este número à loja só se foi você que pediu. Ele vale por 30 minutos.\n\nNão foi você? Não passe a ninguém. Sem ele, nada muda.',
      );
      expect(textoDoCodigo('123456', 'copia', null)).toMatch(/^123456 é o seu código para receber uma cópia dos seus dados\./);
    });

    it('vai ao telefone que está no cadastro, e não ao que a pessoa escreveu ao pedir', async () => {
      const p = await aberto();
      const doCadastro = celular();
      await l.q(`update cliente set telefone = $2 where id = $1`, [p.clienteId, doCadastro]);
      await mandar(p.id);
      expect(l.mandadas.map((m) => m.para)).toEqual([`55${doCadastro}`]);
    });

    it('três errados fecham a tentativa, e o certo já não vale; outro código abre outra', async () => {
      const p = await aberto();
      await mandar(p.id);
      const certo = ultima().codigo;
      await expect(conferir(p.id, outroQue(certo))).rejects.toMatchObject({ response: { code: 'CODIGO_ERRADO', message: 'O código não bate. Restam 2 tentativas.', details: { restam: 2 } } });
      await expect(conferir(p.id, outroQue(certo))).rejects.toMatchObject({ response: { code: 'CODIGO_ERRADO', message: 'O código não bate. Resta 1 tentativa.', details: { restam: 1 } } });
      await expect(conferir(p.id, outroQue(certo))).rejects.toMatchObject(codigo('CODIGO_FECHOU'));
      await expect(conferir(p.id, certo)).rejects.toMatchObject(codigo('SEM_CODIGO'));
      expect(await l.pedido(p.id)).toMatchObject({ prova: null, versao: 1 });
      expect(await tipos(p.id)).toEqual(['codigo_mandado', 'codigo_errado', 'codigo_errado', 'codigo_errado', 'codigo_fechou']);

      // O fechado não segura o seguinte: dá para mandar outro na hora.
      await mandar(p.id);
      // `avisa`: ninguém desta empresa ligou o WhatsApp ao Mister; o presidente vê na tela.
      expect(await conferir(p.id, ultima().codigo)).toEqual({ id: p.id, numero: p.numero, versao: 2, avisa: false });
      expect(await l.pedido(p.id)).toMatchObject({ prova: 'codigo', prova_por: l.marina.colaboradorId, prova_por_nome: 'Marina Alves' });
    });

    it('cinco errados chegando juntos contam três; o certo duas vezes junto confere uma', async () => {
      const p = await aberto();
      await mandar(p.id);
      const certo = ultima().codigo;
      const errados = await l.juntas(LINHA(p.id), ...Array.from({ length: 5 }, () => () => conferir(p.id, outroQue(certo))));
      expect(comoFoi(errados)).toEqual(['CODIGO_ERRADO', 'CODIGO_ERRADO', 'CODIGO_FECHOU', 'SEM_CODIGO', 'SEM_CODIGO']);
      expect((await l.q(`select erros from dados_codigo where pedido_id = $1`, [p.id])).map((x) => x.erros)).toEqual([3]);

      await mandar(p.id);
      const { codigo: novoCodigo } = ultima();
      const certos = await l.juntas(LINHA(p.id), () => conferir(p.id, novoCodigo), () => conferir(p.id, novoCodigo));
      expect(certos.map((x) => (x as any).value)).toEqual([{ id: p.id, numero: p.numero, versao: 2, avisa: false }, { id: p.id, numero: p.numero, versao: 2, avisa: false }]);
      expect((await tipos(p.id)).filter((t) => t === 'conferiu')).toHaveLength(1);
      await expect(conferir(p.id, outroQue(novoCodigo))).rejects.toMatchObject(codigo('JA_CONFERIDO'));
      await expect(mandar(p.id, 2)).rejects.toMatchObject(codigo('JA_CONFERIDO'));
    });

    it('o código de um pedido não serve em outro, e o vencido não serve em nenhum', async () => {
      const [a, b] = [await aberto(), await aberto()];
      await mandar(a.id);
      const doA = ultima().codigo;
      await mandar(b.id);
      if (ultima().codigo !== doA) await expect(conferir(b.id, doA)).rejects.toMatchObject(codigo('CODIGO_ERRADO', { restam: 2 }));
      await recuar(a.id, '31 minutes');
      await expect(conferir(a.id, doA)).rejects.toMatchObject(codigo('CODIGO_VENCEU'));
      await expect(conferir(a.id, doA)).rejects.toMatchObject(codigo('SEM_CODIGO'));
      expect((await l.pedido(a.id)).prova).toBeNull();
    });

    it('o que não saiu não prova nada, e dá para tentar de novo na hora; caindo a conversa, vai pelo caminho do cardápio', async () => {
      await l.ligarWhatsapp('cloud');
      const p = await aberto();
      await l.escreveu(p.telefone);
      Object.assign(l.envio, { cloud: 'cai', cardapio: 'nao_sai' });
      expect(await mandar(p.id)).toMatchObject({ saiu: false });
      await expect(conferir(p.id, '123456')).rejects.toMatchObject(codigo('SEM_CODIGO'));
      l.envio.cardapio = 'cai';
      expect(await mandar(p.id)).toMatchObject({ saiu: false });
      l.envio.cardapio = 'sai';
      expect(await mandar(p.id)).toMatchObject({ saiu: true });
      expect(l.mandadas.map((m) => m.via)).toEqual(['cardapio']);
      expect(await tipos(p.id)).toEqual(['codigo_nao_saiu', 'codigo_nao_saiu', 'codigo_mandado']);
    });

    it('dois toques juntos mandam um código só; o seguinte espera um minuto; e são cinco por dia', async () => {
      const p = await aberto();
      expect(comoFoi(await l.juntas(LINHA(p.id), () => mandar(p.id), () => mandar(p.id)))).toEqual(['CODIGO_HA_POUCO', 'ok']);
      expect(l.mandadas).toHaveLength(1);
      const primeiro = ultima().codigo;
      for (let n = 2; n <= 5; n++) {
        await expect(mandar(p.id)).rejects.toMatchObject(codigo('CODIGO_HA_POUCO'));
        await recuar(p.id, '61 seconds');
        await mandar(p.id);
      }
      // Só o último vale.
      if (primeiro !== ultima().codigo) await expect(conferir(p.id, primeiro)).rejects.toMatchObject(codigo('CODIGO_ERRADO'));
      await recuar(p.id, '61 seconds');
      await expect(mandar(p.id)).rejects.toMatchObject(codigo('MUITOS_CODIGOS'));
      expect(l.mandadas).toHaveLength(5);
      await recuar(p.id, '24 hours');
      await mandar(p.id);
      expect(l.mandadas).toHaveLength(6);
    });

    it('sem celular no cadastro não há código; nem na gravação, nem para quem não tem cadastro', async () => {
      const semFone = await l.equipe('Caio Moura', l.CENTRO, { saiu: true });
      const fixo = await l.equipe('Lia Campos', l.CENTRO, { telefone: '1131234567' });
      for (const colaboradorId of [semFone, fixo]) {
        const p = await l.pedidos.criar(l.paulo, l.CENTRO, novo({ quem: 'equipe', quer: 'copia', porOnde: 'loja', colaboradorId }), HOJE);
        await expect(mandar(p.id)).rejects.toMatchObject(codigo('NAO_CABE'));
      }
      const g = await aberto({ quer: 'gravacao', gravadoDia: '2027-05-15' });
      await expect(mandar(g.id)).rejects.toMatchObject(codigo('NAO_CABE'));
      const semCadastro = await l.pedidos.criar(l.paulo, l.CENTRO, novo({ nome: 'Rosa Pires' }), HOJE);
      await expect(mandar(semCadastro.id)).rejects.toMatchObject(codigo('NAO_CABE'));
      expect(l.mandadas).toEqual([]);
    });

    it('a gerente da loja manda e confere, sem receber o telefone; a outra loja, o suporte e a versão velha, não', async () => {
      const p = await aberto();
      await expect(l.quemE.mandar(l.nilo, l.NORTE, p.id, 1, HOJE)).rejects.toMatchObject(codigo('PEDIDO_NAO_ENCONTRADO'));
      await expect(l.quemE.mandar(l.suporte, null, p.id, 1, HOJE)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
      await expect(l.quemE.conferir(l.suporte, null, p.id, '123456', HOJE)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
      await expect(l.quemE.mandar(l.vizinho, null, p.id, 1, HOJE)).rejects.toMatchObject(codigo('PEDIDO_NAO_ENCONTRADO'));
      await expect(mandar(p.id, 9, l.marina)).rejects.toMatchObject(codigo('MUDOU', { versao: 1 }));
      expect(await mandar(p.id, 1, l.marina)).toEqual({ saiu: true });
      expect(Object.keys(await conferir(p.id, ultima().codigo)).sort()).toEqual(['avisa', 'id', 'numero', 'versao']);

      const trilha = await l.trilha(p.id);
      expect(trilha.map((t) => [t.acao, t.detalhe])).toEqual([
        ['dados.criar', expect.anything()], ['dados.codigo', { numero: p.numero, saiu: true }], ['dados.conferiu', { numero: p.numero, como: 'codigo', dia: '2027-05-19' }],
      ]);
      const escrito = JSON.stringify([trilha, await l.eventos(p.id)]);
      for (const segredo of [p.telefone, ultima().codigo, 'Bruna']) expect(escrito).not.toContain(segredo);
    });
  });

  describe('o PIN de aprovação de quem apaga e entrega', () => {
    let l: LojaDeTeste;
    let hash: string;
    beforeAll(async () => {
      l = await abrirALoja(url());
      hash = await bcrypt.hash(PIN, 4);
    });
    afterAll(() => l?.fechar());

    /** Outra pessoa a cada teste: o teto do dia é dela, e conta pela trilha, que só cresce. */
    const alguem = async (comPin = true): Promise<AuthUser> => {
      const colaboradorId = await l.equipe('Presidente de teste', null, { categoria: 'presidente', funcao: 'Presidente' });
      if (comPin) await insere(l.pool, 'mister_aprovacao', { tenant_id: l.T, colaborador_id: colaboradorId, pin_hash: hash, frase: cifrar('pão na chapa') });
      return { ...l.paulo, colaboradorId } as AuthUser;
    };
    const alvo = (): `pedido:${string}` => `pedido:${randomUUID()}`;
    const erros = async (u: AuthUser, a: string) => (await l.q(`select erros from dados_pin where colaborador_id = $1 and alvo = $2`, [u.colaboradorId, a]))[0]?.erros;

    it('o certo passa e não gasta tentativa; a página mostra a frase da pessoa, ou que falta criar o PIN', async () => {
      const [u, semPin, a] = [await alguem(), await alguem(false), alvo()];
      await l.pin.conferir(u, a, PIN, l.CENTRO);
      expect(await erros(u, a)).toBe(0);
      expect(await l.pin.pagina(u)).toEqual({ tipo: 'aprovacao', frase: 'pão na chapa' });
      expect(await l.pin.pagina(semPin)).toEqual({ tipo: 'criar', frase: null });
      await expect(l.pin.conferir(semPin, a, PIN)).rejects.toMatchObject({ status: 403, ...codigo('SEM_PIN') });
      expect(await erros(semPin, a)).toBe(0);
      for (const torto of ['12345', '123456789', 'abcdef', 730951, undefined, null, '']) await expect(l.pin.conferir(u, a, torto)).rejects.toMatchObject({ status: 400, ...codigo('PIN_FORMATO') });
      expect(await erros(u, a)).toBe(0);
    });

    it('cinco errados fecham este pedido até o dia seguinte; os outros pedidos seguem', async () => {
      const [u, a] = [await alguem(), alvo()];
      for (const resta of ['Restam 4 tentativas', 'Restam 3 tentativas', 'Restam 2 tentativas', 'Resta 1 tentativa']) {
        await expect(l.pin.conferir(u, a, PIN_ERRADO, l.CENTRO)).rejects.toMatchObject({ status: 403, response: { code: 'PIN_ERRADO', message: `PIN incorreto. ${resta}.` } });
      }
      await expect(l.pin.conferir(u, a, PIN_ERRADO, l.CENTRO)).rejects.toMatchObject({ status: 403, ...codigo('PIN_BLOQUEADO') });
      await expect(l.pin.conferir(u, a, PIN)).rejects.toMatchObject({ status: 409, ...codigo('PIN_BLOQUEADO') });
      await l.pin.conferir(u, alvo(), PIN);
      await l.q(`update dados_pin set erros_em = now() - interval '25 hours' where colaborador_id = $1 and alvo = $2`, [u.colaboradorId, a]);
      await l.pin.conferir(u, a, PIN);

      const trilha = await l.q(`select detalhe, unidade_id, actor_id from audit_log where tenant_id = $1 and actor_id = $2 and acao = 'dados_pedido_pin_errado' order by seq`, [l.T, u.colaboradorId]);
      expect(trilha).toEqual([4, 3, 2, 1, 0].map((restam) => ({ detalhe: { em: 'pedido', restam }, unidade_id: l.CENTRO, actor_id: u.colaboradorId })));
      expect(JSON.stringify(trilha)).not.toContain(PIN_ERRADO);
    });

    it('sete errados chegando juntos contam cinco', async () => {
      const [u, a] = [await alguem(), alvo()];
      await l.pin.conferir(u, a, PIN);
      const r = await l.juntas(
        ['select 1 from dados_pin where colaborador_id = $1 and alvo = $2 for update', [u.colaboradorId, a]], ...Array.from({ length: 7 }, () => () => l.pin.conferir(u, a, PIN_ERRADO, l.CENTRO)),
      );
      const como = r.map((x) => (x.status === 'rejected' ? `${x.reason.getStatus()} ${x.reason.getResponse().code}` : 'passou')).sort();
      expect(como).toEqual(['403 PIN_BLOQUEADO', '403 PIN_ERRADO', '403 PIN_ERRADO', '403 PIN_ERRADO', '403 PIN_ERRADO', '409 PIN_BLOQUEADO', '409 PIN_BLOQUEADO']);
      expect(await erros(u, a)).toBe(5);
    });

    it('o teto do dia soma os erros de todos os pedidos: no décimo, nem o certo passa', async () => {
      const [u, outraPessoa] = [await alguem(), await alguem()];
      for (const a of [alvo(), alvo(), alvo()]) for (let n = 0; n < (4 as number); n++) await l.pin.conferir(u, a, PIN_ERRADO, l.CENTRO).catch(() => undefined);
      await expect(l.pin.conferir(u, alvo(), PIN)).rejects.toMatchObject({ status: 403, ...codigo('PIN_TRAVADO') });
      await l.pin.conferir(outraPessoa, alvo(), PIN);
    });
  });

  describe('os ajustes', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());

    it('os de fábrica; salvar só o que mudou deixa o resto como está; o repetido não grava de novo', async () => {
      const FABRICA = { porOnde: 'whatsapp', email: null, oferecerCardapio: true, folgaDias: 5, diasDaLei: 15, guardaImagemDias: 30, perguntarMeses: 6, gerenteCameras: true, advogado: null, avisa: { caso: 'desligado', copia: 'desligado' }, versao: 1, quem: null, quando: null };
      expect(await l.ajustes.ver(l.paulo, HOJE)).toEqual(FABRICA);
      const r = await l.ajustes.salvar(l.paulo, { versao: 1, folgaDias: 7 }, HOJE);
      expect(r).toEqual({ ...FABRICA, folgaDias: 7, versao: 2, quem: 'Paulo Reis', quando: expect.any(String) });
      expect(await l.ajustes.salvar(l.paulo, { versao: 1, folgaDias: 7 }, HOJE)).toEqual(r);
      // Pelo e-mail, sem dizer qual: nada muda. Com ele, vale, e o que a pessoa vê é só o que a loja escolheu.
      await expect(l.ajustes.salvar(l.sonia, { versao: 2, oferecerCardapio: false, porOnde: 'email' }, HOJE)).rejects.toMatchObject(codigo('FALTA_O_EMAIL'));
      expect(await l.ajustes.ver(l.paulo, HOJE)).toEqual(r);
      expect(await comoPedirOsDados(l.db, l.T)).toEqual({ whatsapp: true, email: null });
      const email = 'contato@loja.exemplo';
      expect(await l.ajustes.salvar(l.sonia, { versao: 2, oferecerCardapio: false, porOnde: 'email', email }, HOJE)).toMatchObject({ folgaDias: 7, oferecerCardapio: false, porOnde: 'email', email, versao: 3, quem: 'Sônia Prado' });
      expect(await comoPedirOsDados(l.db, l.T)).toEqual({ whatsapp: false, email });
      await expect(l.ajustes.salvar(l.paulo, { versao: 2, folgaDias: 3 }, HOJE)).rejects.toMatchObject(codigo('MUDOU', { versao: 3 }));
      expect(await l.ajustes.ver(l.vizinho, HOJE)).toEqual(FABRICA);
      const trilha = await l.q(`select detalhe from audit_log where tenant_id = $1 and acao = 'dados.ajustes' order by seq`, [l.T]);
      expect(trilha.map((t) => t.detalhe)).toEqual([
        { folgaDias: { de: 5, para: 7 } }, { porOnde: { de: 'whatsapp', para: 'email' }, email: { mudou: true }, oferecerCardapio: { de: true, para: false } },
      ]);
    });

    it('duas pessoas salvando juntas, da mesma versão: uma salva, e a outra vê o que mudou', async () => {
      const { versao } = await l.ajustes.ver(l.paulo, HOJE);
      const r = await l.juntas(
        ['select 1 from dados_ajuste where tenant_id = $1 for update', [l.T]], () => l.ajustes.salvar(l.paulo, { versao, folgaDias: 3 }, HOJE),
        () => l.ajustes.salvar(l.sonia, { versao, porOnde: 'dois' }, HOJE),
      );
      expect(r.map((x) => (x.status === 'fulfilled' ? 'ok' : (x.reason as any).getResponse().code)).sort()).toEqual(['MUDOU', 'ok']);
      expect((await l.ajustes.ver(l.paulo, HOJE)).versao).toBe(versao + 1);
    });

    it('o e-mail guardado continua com a volta ao WhatsApp, sem aparecer; tirar o e-mail de quem pede por ele é recusado', async () => {
      const agora = async () => (await l.ajustes.ver(l.paulo, HOJE)).versao;
      const email = 'dados@loja.exemplo';
      await l.ajustes.salvar(l.paulo, { versao: await agora(), porOnde: 'dois', email }, HOJE);
      expect(await comoPedirOsDados(l.db, l.T)).toEqual({ whatsapp: true, email });
      await expect(l.ajustes.salvar(l.paulo, { versao: await agora(), email: '' }, HOJE)).rejects.toMatchObject(codigo('FALTA_O_EMAIL'));
      expect(await l.ajustes.salvar(l.paulo, { versao: await agora(), porOnde: 'whatsapp' }, HOJE)).toMatchObject({ porOnde: 'whatsapp', email });
      expect(await comoPedirOsDados(l.db, l.T)).toEqual({ whatsapp: true, email: null });
      expect(await l.ajustes.salvar(l.paulo, { versao: await agora(), email: '' }, HOJE)).toMatchObject({ porOnde: 'whatsapp', email: null });
    });

    it('só o presidente e o C&O; e a folga muda o dia seguro de todo pedido aberto, para os dois lados da loja', async () => {
      for (const u of [l.marina, l.suporte]) {
        await expect(l.ajustes.ver(u, HOJE)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
        await expect(l.ajustes.salvar(u, { versao: 1, folgaDias: 3 }, HOJE)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      }
      const p = await l.pedidos.criar(l.marina, l.CENTRO, novo({ quer: 'copia', dia: '2027-05-12' }), HOJE);
      for (const [folgaDias, seguro] of [[7, 'quinta, 20/05'], [3, 'segunda, 24/05'], [5, 'sexta, 21/05']] as [3 | 5 | 7, string][]) {
        await l.ajustes.salvar(l.paulo, { versao: (await l.ajustes.ver(l.paulo, HOJE)).versao, folgaDias }, HOJE);
        expect((await l.leitura.abrir(l.paulo, null, p.id, HOJE)).prazo.map((x) => x.valor)).toEqual(['15 dias', 'quinta, 27/05', seguro]);
        expect(((await l.leitura.listar(l.marina, l.CENTRO, {}, HOJE)) as any).partes[0].texto).toContain(seguro);
      }
    });
  });
}
