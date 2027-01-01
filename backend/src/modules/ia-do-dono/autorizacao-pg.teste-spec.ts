import { randomUUID } from 'node:crypto';
import type { Bancada } from '../mister/quadro/bancada.teste-spec';
import { abrirAChave, casaComPin, clienteDaIa, pedidoDe, PIN, provaNova, recusou, type ClienteDaIa, type LigacaoDeTeste, type PortaDeTeste } from './a-porta.teste-spec';
import { CLIENTES, emissor } from './enderecos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AUTORIZAÇÃO DA PORTA por HTTP, com o aplicativo inteiro: primeiro tudo o que ela recusa, e só no fim o caminho de quem pode.

const OUTRO = 'z'.repeat(43);

export function provaDaAutorizacao(bancada: () => Bancada, porta: () => PortaDeTeste): void {
  describe('a autorização', () => {
    let b: Bancada, c: ClienteDaIa, fechar: () => void;
    beforeAll(() => {
      fechar = abrirAChave();
      b = bancada();
      c = clienteDaIa(b, porta);
    });
    afterAll(() => fechar());

    const vivos = async (l: LigacaoDeTeste): Promise<number> => (await b.q('select count(*)::int as n from ia_dono_token where ligacao_id = $1 and encerrado_em is null', [l.id]))[0].n;
    const trilha = (tenantId: string): Promise<any[]> => c.trilha(tenantId);

    it('o pedido da página é comparado inteiro: cliente, volta, recurso, desafio e permissão', async () => {
      const casa = await casaComPin(b), l = await c.ligar(casa.presidente);
      const { desafio } = provaNova();
      const ler = (o: Record<string, unknown>) => c.naTela('ler', casa.presidente, { body: pedidoDe('claude', l.endereco, desafio, o) });
      for (const o of [
        { client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata/' }, { client_id: 'https://exemplo.com/cliente.json' }, { client_id: undefined }, { client_id: [CLIENTES.claude.id, CLIENTES.chatgpt.id] },
        { redirect_uri: `${CLIENTES.claude.volta}?x=1` }, { redirect_uri: `${CLIENTES.claude.volta}/outra` }, { redirect_uri: 'https://claude.ai.exemplo.com/api/mcp/auth_callback' }, { redirect_uri: CLIENTES.chatgpt.volta }, { redirect_uri: undefined },
        { resource: `${l.endereco}/` }, { resource: `${emissor()}/${OUTRO}` }, { resource: l.endereco.replace('api.', 'www.') }, { resource: undefined }, { resource: [l.endereco] },
        { code_challenge_method: 'plain' }, { code_challenge_method: undefined }, { code_challenge: 'curto' }, { code_challenge: undefined }, { response_type: 'token' }, { scope: 'consultar mudar' }, { state: 'x'.repeat(2001) },
      ]) {
        expect([o, await recusou(() => ler(o))]).toEqual([o, [400, 'PEDIDO_NAO_VALE']]);
      }
      expect(await recusou(() => ler({ outro: 1 }))).toEqual([400, 'CAMPO_A_MAIS']);
      // A ligação é de uma IA só: a do Claude não abre pelo ChatGPT.
      expect(await recusou(() => c.naTela('ler', casa.presidente, { body: pedidoDe('chatgpt', l.endereco, desafio) }))).toEqual([400, 'PEDIDO_NAO_VALE']);
      expect(await b.q('select 1 from ia_dono_codigo where ligacao_id = $1', [l.id])).toEqual([]);
    });

    it('só a dona da ligação autoriza, e a de outra empresa responde como a que não existe', async () => {
      const casa = await casaComPin(b), outra = await casaComPin(b, 1);
      const gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id, permissoes: { relatorios_vendas: true } as any });
      const dela = await c.ligar(casa.presidente, { dona: gerente, assuntos: ['pedidos'] });
      const corpo = pedidoDe('claude', dela.endereco, provaNova().desafio);
      expect(await recusou(() => c.naTela('ler', casa.presidente, { body: corpo }))).toEqual([403, 'LIGACAO_DE_OUTRA_PESSOA']);
      expect(await recusou(() => c.naTela('autorizar', casa.presidente, { body: { ...corpo, resposta: 'autorizar' } }))).toEqual([403, 'LIGACAO_DE_OUTRA_PESSOA']);
      expect(await recusou(() => c.naTela('ler', outra.presidente, { body: corpo }))).toEqual([400, 'PEDIDO_NAO_VALE']);
      const { ia, volta, onde, assuntos } = await c.naTela('ler', gerente, { body: corpo });
      expect([ia, volta, onde, assuntos]).toEqual(['claude', 'claude.ai', `Só a ${casa.lojas[1].nome}`, ['pedidos']]);
    });

    it('o "não" volta para a IA sem código, e a resposta que não é uma das duas é recusada', async () => {
      const casa = await casaComPin(b), l = await c.ligar(casa.presidente);
      const corpo = pedidoDe('claude', l.endereco, provaNova().desafio);
      expect(await recusou(() => c.naTela('autorizar', casa.presidente, { body: { ...corpo, resposta: 'sim' } }))).toEqual([400, 'RESPOSTA_INVALIDA']);
      const { irPara } = await c.naTela('autorizar', casa.presidente, { body: { ...corpo, resposta: 'nao' } });
      const u = new URL(irPara);
      expect([u.origin + u.pathname, Object.fromEntries(u.searchParams)]).toEqual([CLIENTES.claude.volta, { error: 'access_denied', state: 'estado-da-ia', iss: emissor() }]);
      expect(await b.q('select 1 from ia_dono_codigo where ligacao_id = $1', [l.id])).toEqual([]);
    });

    it('a parada, a vencida e a desligada não autorizam', async () => {
      const casa = await casaComPin(b);
      const ler = (l: LigacaoDeTeste) => c.naTela('ler', casa.presidente, { body: pedidoDe('claude', l.endereco, provaNova().desafio) });
      const [parada, vencida, desligada] = [await c.ligar(casa.presidente), await c.ligar(casa.presidente), await c.ligar(casa.presidente)];
      await b.q(`update ia_dono_ligacao set parou_em = now(), parou_por = 'limite' where id = $1`, [parada.id]);
      await c.noPrazo(vencida.id, -91, -1);
      await c.naTela('desligar', casa.presidente, { params: { id: desligada.id } });
      expect(await recusou(() => ler(parada))).toEqual([409, 'LIGACAO_PARADA']);
      expect(await recusou(() => ler(vencida))).toEqual([409, 'LIGACAO_VENCIDA']);
      expect(await recusou(() => ler(desligada))).toEqual([400, 'PEDIDO_NAO_VALE']);
    });

    it('a troca recusa o que não é um pedido, sem dizer o que não conferiu', async () => {
      const casa = await casaComPin(b), l = await c.ligar(casa.presidente), base = { client_id: CLIENTES.claude.id, redirect_uri: CLIENTES.claude.volta, code: OUTRO, code_verifier: OUTRO, resource: l.endereco };
      const erro = (r: any) => [r.status, r.corpo?.error, r.cabecalhos.get('cache-control')];
      expect(erro(await porta().pedir('POST', `${emissor()}/token`, { cabecalhos: { 'content-type': 'application/json' }, corpo: JSON.stringify({ grant_type: 'authorization_code', ...base }) }))).toEqual([400, 'invalid_request', 'no-store']);
      expect(erro(await c.formulario({}))).toEqual([400, 'invalid_request', 'no-store']);
      expect(erro(await c.formulario({ ...base, grant_type: 'client_credentials' }))).toEqual([400, 'unsupported_grant_type', 'no-store']);
      expect(erro(await c.formulario({ ...base, grant_type: 'authorization_code', client_id: 'outra' }))).toEqual([401, 'invalid_client', 'no-store']);
      expect(erro(await c.formulario({ ...base, grant_type: 'authorization_code', scope: 'mudar' }))).toEqual([400, 'invalid_scope', 'no-store']);
      expect(erro(await c.formulario({ ...base, grant_type: 'authorization_code' }))).toEqual([400, 'invalid_grant', 'no-store']);
      expect(erro(await c.formulario({ ...base, grant_type: 'authorization_code', resource: '' }))).toEqual([400, 'invalid_target', 'no-store']);
      expect(erro(await c.formulario({ grant_type: 'refresh_token', client_id: CLIENTES.claude.id, refresh_token: OUTRO }))).toEqual([400, 'invalid_grant', 'no-store']);
      const repetido = await porta().pedir('POST', `${emissor()}/token`, { cabecalhos: { 'content-type': 'application/x-www-form-urlencoded' }, corpo: `${new URLSearchParams({ ...base, grant_type: 'authorization_code' })}&code=${OUTRO}` });
      expect(erro(repetido)).toEqual([400, 'invalid_request', 'no-store']);
    });

    it('o código com qualquer parte trocada não vale, e se gasta na primeira apresentação', async () => {
      const casa = await casaComPin(b);
      const caso = async (o: (l: LigacaoDeTeste) => Promise<Record<string, string>> | Record<string, string>) => {
        const l = await c.ligar(casa.presidente), a = await c.autorizar(l);
        const r = await c.trocar(l, a.codigo, a.verificador, await o(l));
        expect(r.texto).not.toContain(a.codigo);
        expect(await vivos(l)).toBe(0);
        // O código já foi: a segunda apresentação, agora certa, para a ligação.
        expect((await c.trocar(l, a.codigo, a.verificador)).corpo.error).toBe('invalid_grant');
        expect((await c.linha(l.id)).parou_por).toBe('codigo');
        return [r.status, r.corpo.error];
      };
      expect(await caso(() => ({ code_verifier: provaNova().verificador }))).toEqual([400, 'invalid_grant']);
      expect(await caso(() => ({ code_verifier: 'curto' }))).toEqual([400, 'invalid_grant']);
      expect(await caso(() => ({ redirect_uri: CLIENTES.chatgpt.volta }))).toEqual([400, 'invalid_grant']);
      expect(await caso(() => ({ client_id: CLIENTES.chatgpt.id }))).toEqual([400, 'invalid_grant']);
      expect(await caso(async () => ({ resource: (await c.ligar(casa.presidente)).endereco }))).toEqual([400, 'invalid_target']);
      expect(await caso((l) => ({ resource: `${l.endereco}/` }))).toEqual([400, 'invalid_target']);
    }, 60_000);

    it('o código vence em 5 minutos, e o que foi trocado por outro só vence: não para a ligação', async () => {
      const casa = await casaComPin(b), l = await c.ligar(casa.presidente);
      const codigo = await c.autorizar(l);
      const [{ falta }] = await b.q('select extract(epoch from vence_em - clock_timestamp())::int as falta from ia_dono_codigo where ligacao_id = $1', [l.id]);
      expect(falta).toBeGreaterThan(240);
      expect(falta).toBeLessThanOrEqual(300);
      await b.q(`update ia_dono_codigo set vence_em = clock_timestamp() - interval '1 second' where ligacao_id = $1`, [l.id]);
      expect((await c.trocar(l, codigo.codigo, codigo.verificador)).corpo.error).toBe('invalid_grant');

      const outra = await c.ligar(casa.presidente), velho = await c.autorizar(outra), novo = await c.autorizar(outra);
      expect((await c.trocar(outra, velho.codigo, velho.verificador)).corpo.error).toBe('invalid_grant');
      expect((await c.linha(outra.id)).parou_por).toBeNull();
      expect((await c.trocar(outra, novo.codigo, novo.verificador)).status).toBe(200);
    });

    it('o código usado duas vezes derruba o acesso que ele deu, e a ligação para com a trilha', async () => {
      const casa = await casaComPin(b), l = await c.ligar(casa.presidente), a = await c.autorizar(l);
      const primeiro = await c.trocar(l, a.codigo, a.verificador);
      expect(primeiro.status).toBe(200);
      expect((await c.trocar(l, a.codigo, a.verificador)).corpo.error).toBe('invalid_grant');
      expect(await vivos(l)).toBe(0);
      expect((await c.metodo(l.endereco, primeiro.corpo.access_token, 'tools/list')).status).toBe(401);
      expect((await c.renovar(l, primeiro.corpo.refresh_token)).corpo.error).toBe('invalid_grant');
      const linhas = (await trilha(casa.tenantId)).filter((x) => x.acao === 'so_presidente_ia_do_dono_parou');
      expect(linhas).toHaveLength(1);
      expect(linhas[0]).toMatchObject({ detalhe: { ia: 'claude', porque: 'codigo' }, entidade_id: l.id, actor_id: null });
      // Ao mesmo tempo também: uma troca ganha, a outra para tudo.
      const m = await c.ligar(casa.presidente), x = await c.autorizar(m);
      const juntas = await Promise.all([1, 2, 3].map(() => c.trocar(m, x.codigo, x.verificador)));
      expect(juntas.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
      expect([await vivos(m), (await c.linha(m.id)).parou_por]).toEqual([0, 'codigo']);

      // Religar esta não pede o motivo das consultas, e nem aceita um: não foi por elas que parou. A pessoa autoriza de novo na IA dela.
      const religar = (body: Record<string, unknown>) => c.naTela('religar', casa.presidente, { params: { id: l.id }, body });
      expect(await recusou(() => religar({ porque: 'pergunta', versao: 2, pin: PIN }))).toEqual([400, 'FALTA_O_PORQUE']);
      expect(await religar({ versao: 2, pin: PIN })).toEqual({ id: l.id, versao: 3, ligarDeNovo: true });
      expect((await trilha(casa.tenantId)).filter((x) => x.entidade_id === l.id && x.detalhe.parouPor)).toEqual([expect.objectContaining({ detalhe: { ia: 'claude', parouPor: 'codigo' } })]);
      expect((await c.metodo(l.endereco, primeiro.corpo.access_token, 'tools/list')).status).toBe(401);
      expect((await c.metodo(l.endereco, (await c.entrar(l)).access_token, 'tools/list')).status).toBe(200);
    });

    it('a renovação vale uma vez: a repetida derruba os acessos da mesma entrada', async () => {
      const casa = await casaComPin(b), l = await c.ligar(casa.presidente), um = await c.entrar(l);
      const dois = await c.renovar(l, um.refresh_token);
      expect(dois.status).toBe(200);
      expect(dois.corpo.access_token).not.toBe(um.access_token);
      expect((await c.metodo(l.endereco, dois.corpo.access_token, 'tools/list')).status).toBe(200);
      expect((await c.renovar(l, um.refresh_token)).corpo.error).toBe('invalid_grant');
      for (const t of [um.access_token, dois.corpo.access_token]) expect((await c.metodo(l.endereco, t, 'tools/list')).status).toBe(401);
      expect((await c.renovar(l, dois.corpo.refresh_token)).corpo.error).toBe('invalid_grant');
      // Isto não para a ligação: a pessoa autoriza de novo, com o mesmo endereço.
      expect((await c.linha(l.id)).parou_por).toBeNull();
      expect((await c.metodo(l.endereco, (await c.entrar(l)).access_token, 'tools/list')).status).toBe(200);
    });

    it('a renovação de outra IA, para outro endereço ou vencida não vale', async () => {
      const casa = await casaComPin(b), l = await c.ligar(casa.presidente), outra = await c.ligar(casa.presidente), t = await c.entrar(l);
      expect((await c.renovar(l, t.refresh_token, { client_id: CLIENTES.chatgpt.id })).corpo.error).toBe('invalid_grant');
      expect((await c.renovar(l, t.refresh_token, { resource: outra.endereco })).corpo.error).toBe('invalid_target');
      await b.q(`update ia_dono_token set renova_ate = clock_timestamp() - interval '1 second' where ligacao_id = $1`, [l.id]);
      expect((await c.renovar(l, t.refresh_token)).corpo.error).toBe('invalid_grant');
    });

    it('quem entra de novo fica no lugar de quem estava', async () => {
      const casa = await casaComPin(b), l = await c.ligar(casa.presidente);
      const antes = await c.entrar(l), depois = await c.entrar(l);
      expect((await c.metodo(l.endereco, antes.access_token, 'tools/list')).status).toBe(401);
      expect((await c.metodo(l.endereco, depois.access_token, 'tools/list')).status).toBe(200);
    });

    it('o caminho inteiro, como o da especificação: do 401 à consulta, só com o que a porta diz', async () => {
      const casa = await casaComPin(b), l = await c.ligar(casa.presidente, { ia: 'chatgpt' });
      const semNada = await c.metodo(l.endereco, null, 'tools/list');
      expect(semNada.status).toBe(401);
      const onde = /resource_metadata="([^"]+)"/.exec(semNada.cabecalhos.get('www-authenticate') ?? '')?.[1] as string;
      const recurso = await porta().pedir('GET', onde);
      expect([recurso.status, recurso.corpo.resource]).toEqual([200, l.endereco]);
      const emitente = new URL(recurso.corpo.authorization_servers[0]);
      const servidor = await porta().pedir('GET', `${emitente.origin}/.well-known/oauth-authorization-server${emitente.pathname}`);
      expect([servidor.status, servidor.corpo.issuer]).toEqual([200, emitente.href]);
      expect(new URL(servidor.corpo.authorization_endpoint).pathname).toBe('/autorizar-ia');
      expect(servidor.corpo.token_endpoint).toBe(`${emissor()}/token`);

      const a = await c.autorizar(l);
      expect([a.volta.origin + a.volta.pathname, a.volta.searchParams.get('state'), a.volta.searchParams.get('iss')]).toEqual([CLIENTES.chatgpt.volta, 'estado-da-ia', servidor.corpo.issuer]);
      const t = (await c.trocar(l, a.codigo, a.verificador)).corpo;
      expect(t).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'consultar' });
      const lista = await c.metodo(l.endereco, t.access_token, 'tools/list');
      expect(lista.corpo.result.tools.map((x: any) => x.name)).toEqual(['vendas', 'pedidos', 'estoque', 'contas']);
      expect((await c.consultar(l, t.access_token, 'vendas')).ok).toBe(true);
      expect((await c.linha(l.id)).entrou_em).not.toBeNull();

      // O banco guarda só a impressão: nenhum segredo de verdade está em coluna nenhuma, nem na trilha.
      const guardado = JSON.stringify([
        await c.linha(l.id), await b.q('select * from ia_dono_token where ligacao_id = $1', [l.id]), await b.q('select * from ia_dono_codigo where ligacao_id = $1', [l.id]), await c.lidas(l.id), await trilha(casa.tenantId),
      ]);
      for (const segredo of [l.endereco.split('/').pop() as string, a.codigo, a.verificador, t.access_token, t.refresh_token]) expect(guardado).not.toContain(segredo);
      expect((await trilha(casa.tenantId)).map((x) => x.acao)).toEqual(['so_presidente_ia_do_dono_ligada', 'so_presidente_ia_do_dono_autorizada']);
    });

    it('o acesso não vale em outra ligação, em outra empresa, nem no lugar errado do pedido', async () => {
      const casa = await casaComPin(b), outra = await casaComPin(b, 1);
      const [l, irma, dela] = [await c.ligar(casa.presidente), await c.ligar(casa.presidente), await c.ligar(outra.presidente)];
      const t = await c.entrar(l), t2 = await c.entrar(dela);
      const recusas = [
        await c.metodo(irma.endereco, t.access_token, 'tools/list'), await c.metodo(dela.endereco, t.access_token, 'tools/list'), await c.metodo(l.endereco, t2.access_token, 'tools/list'),
        await c.metodo(`${emissor()}/${OUTRO}`, t.access_token, 'tools/list'), await c.metodo(l.endereco, OUTRO, 'tools/list'), await c.metodo(l.endereco, t.refresh_token, 'tools/list'),
        await c.metodo(`${l.endereco}?access_token=${t.access_token}`, null, 'tools/list'), await c.mandar(l.endereco, null, { jsonrpc: '2.0', id: 1, method: 'tools/list', access_token: t.access_token }),
        await porta().pedir('GET', l.endereco), await porta().pedir('DELETE', l.endereco),
      ];
      // A mesma recusa em todas, também o mesmo texto. O cabeçalho repete o endereço que foi chamado, e mais nada.
      expect(new Set(recusas.map((r) => `${r.status} ${r.corpo?.code} ${r.corpo?.message}`))).toEqual(new Set(['401 SEM_ACESSO Ligue de novo na sua IA.']));
      for (const r of recusas) for (const segredo of [t.access_token, t.refresh_token, l.endereco.split('/').pop() as string]) expect(r.texto).not.toContain(segredo);
      // Quem usou o acesso no lugar errado fica no registro da ligação DELE, uma vez por dia.
      const doRegistro = async (x: LigacaoDeTeste) => (await c.lidas(x.id)).map((r) => [r.desfecho, r.motivo, r.titulo]);
      expect(await doRegistro(l)).toEqual([['nao', 'acesso', 'Uma consulta sem acesso']]);
      expect(await doRegistro(dela)).toEqual([['nao', 'acesso', 'Uma consulta sem acesso']]);
      expect(await doRegistro(irma)).toEqual([]);
      // E o certo continua valendo.
      expect((await c.metodo(l.endereco, t.access_token, 'tools/list')).status).toBe(200);
      const get = await porta().pedir('GET', l.endereco, { cabecalhos: { authorization: `Bearer ${t.access_token}` } });
      expect([get.status, get.cabecalhos.get('allow')]).toEqual([405, 'POST']);
    });

    it('a página de outro site não fala com a porta, e o acesso vencido pede para renovar', async () => {
      const casa = await casaComPin(b), l = await c.ligar(casa.presidente), t = await c.entrar(l);
      const de = (origin: string) => c.mandar(l.endereco, t.access_token, { jsonrpc: '2.0', id: 1, method: 'ping' }, { origin });
      for (const o of ['https://exemplo.com', 'null', 'https://claude.ai.exemplo.com', 'http://claude.ai']) expect([o, (await de(o)).status]).toEqual([o, 403]);
      expect((await de('https://claude.ai')).status).toBe(200);
      await b.q(`update ia_dono_token set vence_em = clock_timestamp() - interval '1 second' where ligacao_id = $1`, [l.id]);
      expect((await c.metodo(l.endereco, t.access_token, 'tools/list')).status).toBe(401);
      expect(await c.lidas(l.id)).toEqual([]);
      const de2 = await c.renovar(l, t.refresh_token);
      expect((await c.metodo(l.endereco, de2.corpo.access_token, 'tools/list')).status).toBe(200);
    });

    it('a trilha e os erros não repetem um id inventado', async () => {
      const casa = await casaComPin(b);
      const id = randomUUID();
      expect(await recusou(() => c.naTela('desligar', casa.presidente, { params: { id } }))).toEqual([404, 'LIGACAO_NAO_ENCONTRADA']);
      expect(await recusou(() => c.naTela('desligar', casa.presidente, { params: { id: 'x' } }))).toEqual([404, 'LIGACAO_NAO_ENCONTRADA']);
      expect(await trilha(casa.tenantId)).toEqual([]);
    });
  });
}
