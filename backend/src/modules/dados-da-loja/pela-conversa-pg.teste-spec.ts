import { randomInt, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ID_DA_EMPRESA_DE_AVALIACAO } from '../../common/avaliacao-do-atendente';
import { assinarConversa, chaveDoTeste } from '../../common/conversa-do-robo';
import { lerFatosDoBanco } from '../atendente/avaliacao/conferencias';
import { limparEmpresaDeAvaliacao } from '../atendente/avaliacao/empresa-de-avaliacao';
import { HOJE, LojaDeTeste, abrirALoja, celular, insere, novo } from './a-loja-de-teste.teste-spec';
import { anotado, foraDaqui, jaAnotado, oferecerOCardapio, perguntarOQue, perguntarSePode, sairDasOfertas, semAnotar } from './pela-conversa';
import { ConversaDoPedido, PedidoPelaConversaService } from './pedido-pela-conversa.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO PELA CONVERSA com o banco (fase CD4): de quem é o pedido sai da ficha assinada e do número que recebeu a conversa (V79); repetir não faz
// dois; e a resposta é a mesma para quem tem e para quem não tem cadastro.

export function provaDoPedidoPelaConversa(url: () => string): void {
  describe('o pedido sobre os dados pela conversa com o atendente', () => {
    let l: LojaDeTeste;
    const senha = process.env.BOT_RESOLVER_SECRET;
    const doCentro = String(randomInt(1e14));
    const daRede = String(randomInt(1e14));
    const daOutra = String(randomInt(1e14));
    const porQr = `inst-${randomUUID()}`;
    beforeAll(async () => {
      process.env.BOT_RESOLVER_SECRET = 'senha-do-robo-de-teste';
      l = await abrirALoja(url());
      const numero = (tenant_id: string, unidade_id: string | null, mais: Record<string, unknown>) => insere(l.pool, 'cardapio_config', { tenant_id, unidade_id, token: randomUUID(), ...mais });
      await numero(l.T, l.CENTRO, { provedor: 'cloud', wa_cloud_phone_id: doCentro });
      await numero(l.T, l.NORTE, { provedor: 'evolution', evolution_instancia: porQr });
      await numero(l.T, null, { provedor: 'cloud', wa_cloud_phone_id: daRede });
      await numero(l.OUTRA, null, { provedor: 'cloud', wa_cloud_phone_id: daOutra });
    });
    afterEach(async () => {
      await l.q(`delete from dados_pedido where tenant_id = any($1::uuid[])`, [[l.T, l.OUTRA]]);
      await l.q(`delete from dados_ajuste where tenant_id = $1`, [l.T]);
      jest.restoreAllMocks();
    });
    afterAll(async () => {
      if (senha === undefined) delete process.env.BOT_RESOLVER_SECRET;
      else process.env.BOT_RESOLVER_SECRET = senha;
      await l?.fechar();
    });

    /** A conversa como o atendente entrega à ferramenta: o telefone com o 55 e o nome do perfil. */
    const conversa = (fone: string, mais: Partial<ConversaDoPedido> = {}, tenantId: string = l.T): ConversaDoPedido =>
      ({ instancia: '', phoneNumberId: doCentro, de: `55${fone}`, nome: 'bru ✨', ficha: assinarConversa(tenantId, `55${fone}`)!, ...mais });
    const APAGAR = { quer: 'apagar', aLojaFaz: false, quem: 'cliente', nome: '' };
    const FACAM = { ...APAGAR, aLojaFaz: true, nome: 'Bruna Teles' };
    const pedir = (c: ConversaDoPedido, corpo: Record<string, unknown>, agora = HOJE) => l.pelaConversa.pedir(c, corpo, agora);
    const gravados = (tenantId: string = l.T) =>
      l.q(
        `select id, unidade_id, numero, quem, quer, por_onde, nome, cliente_id, candidato_id, pediu_dia::text as dia, to_char(pediu_hora, 'HH24:MI') as hora, feito_em
           from dados_pedido where tenant_id = $1 order by numero`,
        [tenantId],
      );
    const fechar = (id: string) => l.q(`update dados_pedido set feito_em = clock_timestamp(), feito_dia = pediu_dia, desfecho = 'respondido' where id = $1`, [id]);

    it('a primeira volta só oferece ou pergunta: nada é gravado, quantas vezes for', async () => {
      const c = conversa(celular());
      expect(await pedir(c, APAGAR)).toEqual(oferecerOCardapio());
      expect(await pedir(c, APAGAR)).toEqual(oferecerOCardapio());
      expect(await pedir(c, { ...APAGAR, quer: 'copia' })).toEqual(perguntarSePode('copia', 'cliente'));
      expect(await pedir(c, { ...APAGAR, quer: 'corrigir' })).toEqual(perguntarSePode('corrigir', 'cliente'));
      expect(await pedir(c, { ...APAGAR, quem: 'candidato' })).toEqual(perguntarSePode('apagar', 'candidato'));
      expect(await pedir(c, { ...APAGAR, quer: '' })).toEqual(perguntarOQue());
      expect(await pedir(c, { ...FACAM, quer: 'ofertas' })).toEqual(sairDasOfertas());
      expect(await gravados()).toEqual([]);
    });

    it('"Oferecer primeiro o cardápio" desligado nos Ajustes: pergunta direto se pode anotar', async () => {
      await insere(l.pool, 'dados_ajuste', { tenant_id: l.T, oferecer_cardapio: false });
      expect(await pedir(conversa(celular()), APAGAR)).toEqual(perguntarSePode('apagar', 'cliente'));
    });

    it('"façam vocês": o pedido entra na lista da loja, com o dia e a hora de lá, sem autor; e a resposta não conta nada', async () => {
      const fone = celular();
      const clienteId = await l.cliente('Bruna Teles', fone);
      expect(await pedir(conversa(fone), FACAM)).toEqual(anotado('apagar'));
      const [p, sobra] = await gravados();
      expect(sobra).toBeUndefined();
      expect(p).toMatchObject({
        unidade_id: l.CENTRO, quem: 'cliente', quer: 'apagar', por_onde: 'whatsapp', nome: 'Bruna Teles', cliente_id: clienteId, candidato_id: null, dia: '2027-05-19', hora: '09:20', feito_em: null,
      });
      expect((await l.eventos(p.id)).map((e: any) => [e.tipo, e.por_id])).toEqual([['pediu', null], ['achou_cadastro', null]]);
      expect(await l.trilha(p.id)).toEqual([expect.objectContaining({ acao: 'dados.criar', tipo: 'lgpd', actor_id: null, unidade_id: l.CENTRO })]);
      const gaveta: any = await l.leitura.abrir(l.paulo, null, p.id, HOJE);
      expect(JSON.stringify(gaveta)).toContain('A pessoa pediu pela conversa');
    });

    it('quem não tem cadastro recebe a mesma resposta, e o pedido entra do mesmo jeito', async () => {
      expect(await pedir(conversa(celular()), FACAM)).toEqual(anotado('apagar'));
      expect(await gravados()).toEqual([expect.objectContaining({ cliente_id: null, nome: 'Bruna Teles', unidade_id: l.CENTRO })]);
    });

    it('sem o nome dito, vale o do perfil; e candidato é candidato', async () => {
      const fone = celular();
      const candidatoId = await l.candidato('Caio Moura', fone, l.NORTE);
      expect(await pedir(conversa(fone, { nome: 'Caio M.' }), { ...FACAM, nome: '', quem: 'candidato' })).toEqual(anotado('apagar'));
      expect(await gravados()).toEqual([expect.objectContaining({ quem: 'candidato', nome: 'Caio M.', candidato_id: candidatoId })]);
    });

    it('repetir não faz dois, com ou sem cadastro, nas duas voltas e ao mesmo tempo', async () => {
      const [com, sem] = [celular(), celular()];
      await l.cliente('Bruna Teles', com);
      for (const fone of [com, sem]) {
        const juntas = await Promise.all([1, 2, 3].map(() => pedir(conversa(fone), FACAM)));
        for (const r of juntas) expect(r).toMatchObject({ ok: true, anotado: true });
        expect(await pedir(conversa(fone), { ...FACAM, nome: 'Bruna' })).toEqual(jaAnotado('apagar'));
        expect(await pedir(conversa(fone), APAGAR)).toEqual(jaAnotado('apagar'));
      }
      expect((await gravados()).map((p) => p.quer)).toEqual(['apagar', 'apagar']);
      // Outra coisa é outro pedido.
      expect(await pedir(conversa(com), { ...FACAM, quer: 'copia' })).toEqual(anotado('copia'));
      expect((await gravados()).map((p) => p.quer)).toEqual(['apagar', 'apagar', 'copia']);
    });

    it('já tinha pedido no balcão: a conversa não abre outro', async () => {
      const fone = celular();
      await l.cliente('Bruna Teles', fone);
      await l.pedidos.criar(l.marina, l.CENTRO, novo({ nome: 'Bruna Teles', quem: 'cliente', quer: 'apagar', porOnde: 'loja', telefone: fone }) as any, HOJE);
      expect(await pedir(conversa(fone), FACAM)).toEqual(jaAnotado('apagar'));
      expect(await gravados()).toHaveLength(1);
    });

    it('fechado, a pessoa pode pedir de novo; no décimo segundo, quem cuida é a equipe', async () => {
      const c = conversa(celular());
      for (let i = 0; i < 12; i += 1) {
        expect(await pedir(c, FACAM)).toEqual(anotado('apagar'));
        const [aberto] = (await gravados()).filter((p) => p.feito_em === null);
        await fechar(aberto.id);
      }
      expect(await pedir(c, FACAM)).toEqual(semAnotar('muitas_vezes'));
      expect(await gravados()).toHaveLength(12);
      expect(await pedir(c, APAGAR)).toEqual(oferecerOCardapio());
    });

    it('V79: sem a ficha, com a de outra pessoa, a de outra empresa, a vencida ou por outro canal, nada se faz', async () => {
      const [fone, alheio] = [celular(), celular()];
      const c = conversa(fone);
      const vencida = assinarConversa(l.T, `55${fone}`, Date.now() - 13 * 3_600_000)!;
      const tortas: [string, ConversaDoPedido][] = [
        ['sem ficha', { ...c, ficha: '' }],
        ['a ficha de outro telefone', { ...c, ficha: conversa(alheio).ficha }],
        ['o telefone trocado', { ...c, de: `55${alheio}` }],
        ['a ficha de outra empresa', conversa(fone, {}, l.OUTRA)],
        ['o número de outra empresa', { ...c, phoneNumberId: daOutra }],
        ['a ficha vencida', { ...c, ficha: vencida }],
        ['um número que não é de ninguém', { ...c, phoneNumberId: '999' }],
        ['sem número nenhum', { ...c, phoneNumberId: '' }],
        ...['ig:178414', 'fb:102030', 'cm:179001', `chat:${randomUUID()}`].map((k): [string, ConversaDoPedido] => [k, { ...c, phoneNumberId: '', instancia: k, de: k }]),
      ];
      for (const [nome, torta] of tortas) for (const corpo of [APAGAR, FACAM]) expect([nome, await pedir(torta, corpo)]).toEqual([nome, foraDaqui()]);
      expect([...(await gravados()), ...(await gravados(l.OUTRA))]).toEqual([]);
    });

    it('a loja é a do número que recebeu a conversa: a do QR Code, a da rede inteira e a única loja', async () => {
      expect(await pedir(conversa(celular(), { phoneNumberId: '', instancia: porQr }), FACAM)).toEqual(anotado('apagar'));
      expect(await pedir(conversa(celular(), { phoneNumberId: daRede }), FACAM)).toEqual(anotado('apagar'));
      expect((await gravados()).map((p) => p.unidade_id)).toEqual([l.NORTE, null]);
      expect(await pedir(conversa(celular(), { phoneNumberId: daOutra }, l.OUTRA), FACAM)).toEqual(anotado('apagar'));
      expect((await gravados(l.OUTRA)).map((p) => p.unidade_id)).toEqual([l.DA_OUTRA]);
    });

    it('na conversa de teste, o mesmo caminho sem gravar; no teste do Direct, a equipe', async () => {
      const teste = async (canal: string) => chaveDoTeste((await insere(l.pool, 'atendente_teste', { tenant_id: l.T, canal })).id);
      const [whatsapp, direct] = [await teste('whatsapp'), await teste('direct')];
      const c = (k: string): ConversaDoPedido => ({ instancia: k, phoneNumberId: '', de: k, nome: 'Teste', ficha: '' });
      expect(await pedir(c(whatsapp), APAGAR)).toEqual(oferecerOCardapio());
      expect(await pedir(c(whatsapp), FACAM)).toEqual(anotado('apagar', { simulado: true }));
      expect(await pedir(c(direct), FACAM)).toEqual(foraDaqui());
      expect(await pedir(c(chaveDoTeste(randomUUID())), FACAM)).toEqual(foraDaqui());
      expect(await gravados()).toEqual([]);
    });

    it('com a separação por empresa ligada no banco, a conversa segue anotando', async () => {
      expect(await l.comoNoAr.pelaConversa.pedir(conversa(celular()), FACAM, HOJE)).toEqual(anotado('apagar'));
      expect(await gravados()).toHaveLength(1);
    });

    it('a avaliação do atendente acha o pedido pela conversa, e a rodada seguinte começa sem ele', async () => {
      const [t, numero] = [ID_DA_EMPRESA_DE_AVALIACAO, String(randomInt(1e14))];
      await l.q(`insert into empresa (id, nome) values ($1, 'Loja de avaliação') on conflict (id) do nothing`, [t]);
      // A empresa da avaliação tem o id fixo: o número de uma rodada anterior, no mesmo banco, sai antes.
      await l.q(`delete from cardapio_config where tenant_id = $1`, [t]);
      await insere(l.pool, 'cardapio_config', { tenant_id: t, unidade_id: null, token: randomUUID(), provedor: 'cloud', wa_cloud_phone_id: numero });
      const [fone, outro] = [celular(), celular()];
      const [{ desde }] = await l.q(`select clock_timestamp()::text as desde`);
      const lidos = async (f: string) => (await lerFatosDoBanco(l.db, `55${f}`, desde, null)).sobreOsDados;
      expect(await pedir(conversa(fone, { phoneNumberId: numero }, t), APAGAR)).toEqual(oferecerOCardapio());
      expect(await lidos(fone)).toEqual([]);
      expect(await pedir(conversa(fone, { phoneNumberId: numero }, t), FACAM)).toEqual(anotado('apagar'));
      expect([await lidos(fone), await lidos(outro)]).toEqual([['apagar'], []]);
      expect(await limparEmpresaDeAvaliacao(l.db)).toEqual({ ficaram: [] });
      expect(await gravados(t)).toEqual([]);
    });

    it('o banco caiu: a orientação é a equipe, e o log não traz o telefone nem o nome', async () => {
      const avisos: string[] = [];
      jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: unknown) => void avisos.push(String(m)));
      const fone = celular();
      const caiu = { execute: async () => Promise.reject(Object.assign(new Error(`a consulta com 55${fone}`), { code: '57014' })) };
      expect(await new PedidoPelaConversaService(caiu as any, l.pedidos).pedir(conversa(fone), FACAM, HOJE)).toEqual(semAnotar('falha'));
      expect(avisos).toEqual([expect.stringContaining('57014')]);
      expect(avisos[0]).not.toContain(fone);
      expect(avisos[0]).not.toContain('Bruna');
    });
  });
}
