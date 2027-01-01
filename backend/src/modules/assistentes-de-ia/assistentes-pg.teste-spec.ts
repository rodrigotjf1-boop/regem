import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO, somarDias } from '../../common/data';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { CardapioPublicoController } from '../cardapio/cardapio.controller';
import type { PortaDeTeste } from '../ia-do-dono/a-porta.teste-spec';
import { letras, type Bancada, type CasaDeTeste } from '../mister/quadro/bancada.teste-spec';
import { AssistentesDeIaController, ChegadaDoAssistenteController } from './assistentes-de-ia.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS do cartão "Assistentes de IA" (não roda sozinho): as portas de verdade, com o aplicativo inteiro.

export const codigoDoCardapio = (): string => `teste${letras(16)}`;

export interface CardapioDeTeste {
  id: string;
  token: string;
}
/** O cardápio público de uma loja, com o horário da semana. `loja` nula: o da empresa inteira. */
export async function comCardapio(b: Bancada, casa: CasaDeTeste, loja: string | null, o: Record<string, unknown> = {}): Promise<CardapioDeTeste> {
  const c = await b.inserir('cardapio_config', {
    tenant_id: casa.tenantId, unidade_id: loja, token: codigoDoCardapio(), ativo: true, modo: 'online',
    horarios: JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '18:00', fecha: '23:30', ativo: true }))), ...o,
  });
  return { id: c.id, token: c.token };
}

export const naPortaDosAssistentes = (b: Bancada) => {
  const c = () => b.peca(AssistentesDeIaController);
  return {
    cartao: (user: AuthUser, loja?: string) => pelaRota(c(), 'cartao', { user, headers: loja ? { 'x-unidade-id': loja } : {} }),
    mudar: (user: AuthUser, id: string, body: unknown) => pelaRota(c(), 'mudar', { user, params: { id }, body }),
    pedir: (user: AuthUser, body: unknown) => pelaRota(c(), 'pedir', { user, body }),
    responder: (user: AuthUser, id: string, body: unknown) => pelaRota(c(), 'responder', { user, params: { id }, body }),
    previa: (user: AuthUser, body: unknown) => pelaRota(c(), 'previa', { user, body }),
    corrigir: (user: AuthUser, body: unknown) => pelaRota(c(), 'corrigir', { user, body }),
    deixar: (user: AuthUser, body: unknown) => pelaRota(c(), 'deixar', { user, body }),
    chegou: (token: string, body: unknown) => pelaRota(b.peca(ChegadaDoAssistenteController), 'chegou', { user: null, params: { token }, body }),
    menu: (token: string) => pelaRota(b.peca(CardapioPublicoController), 'menu', { user: null, params: { token } }),
  };
};

const recusou = async (fazer: () => Promise<unknown>): Promise<[number, string]> => {
  const e: any = await fazer().then(() => null, (x) => x);
  if (typeof e?.getResponse !== 'function') throw e ?? new Error('não recusou');
  return [e.getStatus(), e.getResponse()?.code ?? ''];
};

export function provaDosAssistentes(bancada: () => Bancada, porta: () => PortaDeTeste): void {
  describe('o cartão "Assistentes de IA"', () => {
    let b: Bancada;
    let p: ReturnType<typeof naPortaDosAssistentes>;
    beforeAll(() => {
      b = bancada();
      p = naPortaDosAssistentes(b);
    });

    it('o presidente vê cada loja, com o que falta; o gerente, só a dele; e a de outra empresa não aparece', async () => {
      const casa = await b.novaCasa(2);
      const outra = await b.novaCasa(1);
      await comCardapio(b, outra, outra.lojas[0].id);
      const [k1, k2] = [await comCardapio(b, casa, casa.lojas[0].id), await comCardapio(b, casa, casa.lojas[1].id, { ativo: false })];
      const gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const produto = async (o: Record<string, unknown>) => b.inserir('produto', { tenant_id: casa.tenantId, nome: `Prato ${letras(6)}`, ativo: true, preco_venda: '20.00', ...o });
      await produto({ descricao: 'Pão, carne e queijo' });
      await produto({ descricao: null });

      const c = await p.cartao(casa.presidente);
      expect(c.cardapios.map((x: any) => [x.id, x.ativo, x.leem])).toEqual(expect.arrayContaining([[k1.id, true, true], [k2.id, false, true]]));
      expect(c.cardapios).toHaveLength(2);
      const daLoja = c.fatos.filter((f: any) => f.loja === casa.lojas[0].nome);
      expect(daLoja).toHaveLength(c.fatos.length); // o cardápio desligado não tem página para ler
      const situacao = Object.fromEntries(daLoja.map((f: any) => [f.item, [f.situacao, f.noRegem]]));
      expect(situacao.horario).toEqual(['certo', 'Das 18:00 às 23:30']);
      expect(situacao.telefone).toEqual(['preencher', 'Falta preencher']);
      expect(situacao.descricao).toEqual(['preencher', '1 de 2 pratos']);
      expect(situacao.alergenos).toEqual(['preencher', '0 de 2 pratos']);
      expect(c.contagem.todos).toBe(c.fatos.length);
      expect(c.contagem.diferente + c.contagem.branco).toBe(0); // o Google ainda não entra
      expect(c.proxima.dia > hojeISO()).toBe(true);

      const g = await p.cartao(gerente);
      expect(g.presidente).toBe(false);
      expect(g.cardapios.map((x: any) => x.id)).toEqual([k1.id]);
      expect(await recusou(async () => p.cartao({ ...gerente, unidadeId: null }))).toEqual([403, 'SEM_LOJA']);
      expect((await p.cartao(casa.presidente, casa.lojas[1].id)).cardapios.map((x: any) => x.id)).toEqual([k2.id]);
    });

    it('tirar o cardápio dos assistentes: a página pública passa a dizer, quem tem o link continua abrindo, e ligar de novo volta', async () => {
      const casa = await b.novaCasa(1);
      const outra = await b.novaCasa(1);
      const k = await comCardapio(b, casa, casa.lojas[0].id);
      const antes = await p.menu(k.token);
      expect('foraDosAssistentes' in antes).toBe(false);

      expect(await p.mudar(casa.presidente, k.id, { leem: false })).toEqual({ id: k.id, leem: false, mudou: true });
      expect(await p.mudar(casa.presidente, k.id, { leem: false })).toEqual({ id: k.id, leem: false, mudou: false });
      const fora = await p.menu(k.token);
      expect(fora.foraDosAssistentes).toBe(true);
      expect(fora.horarios).toEqual(antes.horarios);
      expect((await p.cartao(casa.presidente)).cardapios[0].leem).toBe(false);

      await p.mudar(casa.presidente, k.id, { leem: true });
      expect('foraDosAssistentes' in (await p.menu(k.token))).toBe(false);
      expect(await recusou(async () => p.mudar(outra.presidente, k.id, { leem: false }))).toEqual([404, 'CARDAPIO_NAO_ENCONTRADO']);
      expect((await recusou(async () => p.mudar(casa.presidente, k.id, {})))[0]).toBe(400);
      expect((await recusou(async () => p.mudar(casa.presidente, k.id, { leem: false, token: 'x' })))[1]).toBe('CAMPO_A_MAIS');
      const trilha = await b.q(`select acao from audit_log where tenant_id = $1 and entidade_id = $2`, [casa.tenantId, k.id]);
      expect(trilha.map((t) => t.acao).sort()).toEqual(['assistentes_desligados', 'assistentes_ligados']);
    });

    it('quem chegou: um número por dia, loja e assistente, e nada mais — nem quando a página manda o nome da pessoa', async () => {
      const casa = await b.novaCasa(2);
      const [k1, k2] = [await comCardapio(b, casa, casa.lojas[0].id), await comCardapio(b, casa, casa.lojas[1].id)];
      const nome = `Quitéria ${letras(10)}`;
      const pessoa = { nome, telefone: '11900000000', sessao: randomUUID(), pedidoId: randomUUID() };
      await Promise.all(Array.from({ length: 6 }, () => p.chegou(k1.token, { assistente: 'chatgpt', ...pessoa })));
      await p.chegou(k2.token, { assistente: 'muse' });
      for (const errado of ['google', 'CHATGPT', '', nome, null, 7, ['chatgpt'], { a: 1 }]) expect(await p.chegou(k1.token, { assistente: errado })).toEqual({ ok: true });
      expect(await p.chegou(codigoDoCardapio(), { assistente: 'chatgpt' })).toEqual({ ok: true }); // a loja que não existe responde igual

      const linhas = await b.q('select * from assistente_chegada where tenant_id = $1 order by assistente', [casa.tenantId]);
      expect(linhas.map((l) => [l.unidade_id, l.assistente, l.visitas])).toEqual([[casa.lojas[0].id, 'chatgpt', 6], [casa.lojas[1].id, 'muse', 1]]);
      expect(Object.keys(linhas[0]).sort()).toEqual(['assistente', 'dia', 'id', 'tenant_id', 'unidade_id', 'visitas']);
      expect(JSON.stringify(linhas)).not.toContain(nome.split(' ')[1]);

      // O que passou dos 30 dias não entra na conta, e o gerente soma só a loja dele.
      const hoje = hojeISO();
      for (const [dias, quantas] of [[29, 3], [30, 100]]) await b.inserir('assistente_chegada', { tenant_id: casa.tenantId, unidade_id: casa.lojas[0].id, dia: somarDias(hoje, -dias), assistente: 'chatgpt', visitas: quantas });
      const c = await p.cartao(casa.presidente);
      expect([c.chegou.total, c.chegou.dias, c.chegou.por]).toEqual([10, 30, [{ assistente: 'chatgpt', nome: 'ChatGPT', quantos: 9 }, { assistente: 'muse', nome: 'Muse, da Meta', quantos: 1 }]]);
      const gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id });
      expect((await p.cartao(gerente)).chegou.total).toBe(1);
    });

    it('a página manda como formulário, também do endereço da própria loja, que a API não conhece, e a chegada conta', async () => {
      const casa = await b.novaCasa(1);
      const k = await comCardapio(b, casa, casa.lojas[0].id);
      const daPagina = (origin: string, corpo: string) =>
        porta().pedir('POST', `/api/v1/publico/cardapio/${k.token}/chegada-assistente`, { cabecalhos: { origin, 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' }, corpo });
      for (const origin of ['https://app.exemplo.com', 'https://links.exemplo.com'])
        expect(await daPagina(origin, 'assistente=muse')).toMatchObject({ status: 200, corpo: { ok: true } });
      expect((await daPagina('https://links.exemplo.com', 'assistente=muse&assistente=claude')).corpo).toEqual({ ok: true }); // dois nomes: nenhum
      expect((await b.q('select assistente, visitas from assistente_chegada where tenant_id = $1', [casa.tenantId])).map((l) => [l.assistente, l.visitas])).toEqual([['muse', 2]]);
    });

    it('o cardápio da empresa inteira soma numa linha só, também com as chegadas juntas', async () => {
      const casa = await b.novaCasa(1);
      const k = await comCardapio(b, casa, null);
      await Promise.all(Array.from({ length: 5 }, () => p.chegou(k.token, { assistente: 'claude' })));
      expect((await b.q('select visitas from assistente_chegada where tenant_id = $1', [casa.tenantId])).map((l) => l.visitas)).toEqual([5]);
    });

    it('o gerente pede, uma vez só; o presidente vê de quem é, de qual loja, e responde', async () => {
      const casa = await b.novaCasa(2);
      const [ana, carlos] = [casa.presidente, await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id, nome: 'Carlos Lima' })];
      const outro = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      expect(await p.pedir(carlos, { item: 'telefone' })).toEqual({ pedido: true, repetido: false });
      expect(await p.pedir(carlos, { item: 'telefone' })).toEqual({ pedido: true, repetido: true });
      expect((await recusou(async () => p.pedir(carlos, { item: 'senha' })))[1]).toBe('ITEM_INVALIDO');

      const [pedido] = (await p.cartao(ana)).pedidos;
      expect(pedido).toMatchObject({ item: 'telefone', nome: 'Telefone', loja: casa.lojas[1].nome, quem: 'Carlos Lima' });
      expect((await p.cartao(ana, casa.lojas[0].id)).pedidos.map((x: any) => x.id)).toEqual([pedido.id]); // com outra loja no topo da tela, também
      expect((await p.cartao(carlos)).pedidos).toHaveLength(1);
      expect((await p.cartao(outro)).pedidos).toHaveLength(0);
      expect(await recusou(async () => p.responder((await b.novaCasa(1)).presidente, pedido.id, { situacao: 'feito' }))).toEqual([404, 'PEDIDO_FECHADO']);
      expect((await recusou(async () => p.responder(ana, pedido.id, { situacao: 'aberto' })))[1]).toBe('RESPOSTA_INVALIDA');
      expect(await p.responder(ana, pedido.id, { situacao: 'feito' })).toEqual({ id: pedido.id, situacao: 'feito' });
      expect(await recusou(async () => p.responder(ana, pedido.id, { situacao: 'agora_nao' }))).toEqual([404, 'PEDIDO_FECHADO']);
      expect((await p.cartao(ana)).pedidos).toHaveLength(0);
      expect(await p.pedir(carlos, { item: 'telefone' })).toEqual({ pedido: true, repetido: false }); // resolvido, ele pode pedir de novo
    });
  });
}
