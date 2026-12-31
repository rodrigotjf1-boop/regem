import { randomUUID } from 'node:crypto';
import { CANCELADO_PELO_CLIENTE } from '../../../common/cancelamento-pelo-cliente';
import { DRIZZLE } from '../../../db/drizzle.module';
import { JUSTIFICATIVA_DO_CPF } from '../../fiscal/troca-da-nota';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { naPorta } from './semente.teste-spec';
import { AutorizacoesSozinhoService, type TelaDoSozinho } from './sozinho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "O que já sai sozinho" (AG12, SQ-11) com Postgres: cada conta sai do registro que a própria coisa deixa. Roda por `autorizacoes-pg.spec.ts`. O
// relógio da prova é parado: quinta, 20/05/2027, meio-dia em São Paulo, para o mês e o dia não dependerem de quando ela roda.

const AGORA = new Date('2027-05-20T15:00:00Z');
const HOJE_CEDO = '2027-05-20T12:00:00Z';
const ONTEM = '2027-05-19T18:00:00Z';
const DIA_3 = '2027-05-03T18:00:00Z';
/** Abril em São Paulo, mas já maio no relógio do servidor. */
const ABRIL_A_NOITE = '2027-05-01T02:30:00Z';

export function provaDoQueJaSai(bancada: () => Bancada): void {
  describe('o que já sai sozinho', () => {
    let b: Bancada;
    let antes: string | undefined;
    beforeAll(() => {
      b = bancada();
      antes = process.env.ATENDENTE_NO_REGEM;
      process.env.ATENDENTE_NO_REGEM = 'todas';
    });
    afterAll(() => {
      if (antes === undefined) delete process.env.ATENDENTE_NO_REGEM;
      else process.env.ATENDENTE_NO_REGEM = antes;
    });
    const ler = (u: any): Promise<TelaDoSozinho> => b.peca(AutorizacoesSozinhoService).daTela(u, AGORA);
    const linha = (t: TelaDoSozinho, id: string) => t.linhas.find((l) => l.id === id);

    const cancelado = async (casa: CasaDeTeste, loja: string | null, em: string, o: { motivo?: string; voltou?: string; devolvido?: string; situacao?: string } = {}): Promise<string> => {
      const p = await b.inserir('pedido_externo', {
        tenant_id: casa.tenantId, unidade_id: loja, canal: 'cardapio', external_id: randomUUID(), status: 'cancelado', cancelado_em: em, criado_em: em, motivo_cancelamento: o.motivo ?? `${CANCELADO_PELO_CLIENTE}: demorou`,
      });
      if (o.voltou)
        await b.inserir('pedido_estorno', { tenant_id: casa.tenantId, pedido_id: p.id, provedor: 'mercadopago', valor: o.voltou, situacao: o.situacao ?? 'feito', devolvido: o.devolvido ?? null, feito_em: em });
      return p.id;
    };
    const aviso = async (casa: CasaDeTeste, loja: string | null, acao: string, em: string, o: { destino?: string; resultado?: string } = {}) => {
      const p = await b.inserir('pedido_externo', { tenant_id: casa.tenantId, unidade_id: loja, canal: 'cardapio', external_id: randomUUID(), status: 'entregue', criado_em: em });
      return b.inserir('pedido_envio', { tenant_id: casa.tenantId, unidade_id: loja, pedido_id: p.id, destino: o.destino ?? 'cliente_whatsapp', acao, resultado: o.resultado ?? 'enviado', criado_em: em });
    };

    it('o cancelamento: só o do cliente pelo atendente, no dia e no mês da loja, com o que voltou no Pix', async () => {
      const casa = await b.novaCasa(2);
      const [a, outra] = casa.lojas.map((l) => l.id);
      await b.q(`update unidade set timezone = 'America/Manaus' where id = $1`, [outra]);
      await cancelado(casa, a, HOJE_CEDO, { voltou: '30.00' });
      await cancelado(casa, a, DIA_3, { voltou: '50.00', devolvido: '47.90' });
      // O estorno que não saiu não voltou para ninguém.
      await cancelado(casa, a, ONTEM, { voltou: '80.00', situacao: 'falhou' });
      // Meia-noite e meia em São Paulo ainda é ontem em Manaus.
      await cancelado(casa, outra, '2027-05-20T03:30:00Z');
      // Ficam de fora: o que a equipe cancelou e o de abril no relógio da loja.
      await cancelado(casa, a, HOJE_CEDO, { motivo: 'Cliente não atendeu' });
      await cancelado(casa, a, ABRIL_A_NOITE);

      const t = await ler(casa.presidente);
      expect(t).toMatchObject({ nivel: 'presidente', mes: 'maio', lidoEm: AGORA.toISOString() });
      expect(linha(t, 'cancela')).toMatchObject({ ligado: true, conta: 'contado', mes: 4, hoje: 1, centavos: 7790, limite: 'Sem limite por dia', de: null, cheio: null });
      expect(t.soma).toMatchObject({ dinheiro: 4, assinada: 0 });
    });

    it('com o limite da loja, a linha diz quantos já foram, e o que acontece quando ele chega', async () => {
      const casa = await b.novaCasa(2);
      const [a, outra] = casa.lojas;
      await b.inserir('robo_config', { tenant_id: casa.tenantId, cancela_por_dia: 3 });
      for (let i = 0; i < 3; i++) await cancelado(casa, a.id, HOJE_CEDO);
      await cancelado(casa, outra.id, HOJE_CEDO);
      const gerente = await b.pessoa(casa, 'gerente', { loja: a.id });

      // Nas duas lojas juntas, "de 3" não diz nada: o limite é de cada uma.
      expect(linha(await ler(casa.presidente), 'cancela')).toMatchObject({ limite: 'Até 3 por dia em cada loja', hoje: 4, de: null, cheio: { titulo: `O limite de hoje chegou na ${a.nome}`, texto: 'O próximo vai para a equipe, no Atendimento.' } });
      const dele = linha(await ler(gerente), 'cancela');
      expect(dele).toMatchObject({ limite: 'Até 3 por dia', hoje: 3, de: 3, cheio: { titulo: 'O limite de hoje chegou' }, centavos: null });
    });

    it('o item devolvido, a nota com o CPF e as mensagens: cada um no registro dele', async () => {
      const casa = await b.novaCasa(1);
      const loja = casa.lojas[0].id;
      const t = { tenant_id: casa.tenantId, unidade_id: loja };
      await b.inserir('robo_config', { tenant_id: casa.tenantId, devolve_item_pix: true, conferir_entrega: true, aviso_atraso: false });
      const troca = async (o: { origem?: string; situacao?: string; pedido?: object; voltou?: string }) => {
        const p = await b.inserir('pedido_externo', { ...t, canal: 'cardapio', external_id: randomUUID(), status: 'confirmado', criado_em: ONTEM });
        const id = randomUUID();
        await b.inserir('pedido_alteracao', { id, ...t, pedido_id: p.id, origem: o.origem ?? 'robo', situacao: o.situacao ?? 'aplicada', pedido: JSON.stringify(o.pedido ?? { devolverNoPix: 1200 }), created_at: ONTEM, updated_at: ONTEM });
        if (o.voltou) await b.inserir('pedido_devolucao_pix', { id, ...t, pedido_id: p.id, descricao: 'Refrigerante', valor: o.voltou, provedor: 'mercadopago', situacao: 'feito', feito_em: ONTEM });
      };
      await troca({ voltou: '12.00' });
      await troca({ pedido: { tirar: [] } });
      await troca({ origem: 'painel' });
      await troca({ situacao: 'recusada' });
      let numero = 10;
      const nota = (o: Record<string, unknown> = {}) =>
        b.inserir('nota_fiscal', { ...t, numero: ++numero, serie: 1, status: 'cancelada', cancelada_em: ONTEM, justificativa_cancelamento: JUSTIFICATIVA_DO_CPF, ...o });
      await nota();
      await nota({ justificativa_cancelamento: 'Pedido cancelado pela loja' });
      await nota({ cancelada_por_id: casa.presidente.colaboradorId });
      for (const acao of ['confirmado', 'saiu_entrega', 'entregue']) await aviso(casa, loja, acao, HOJE_CEDO);
      await aviso(casa, loja, 'confirmado', DIA_3, { destino: 'cliente_cardapio' });
      await aviso(casa, loja, 'confirmado', DIA_3, { resultado: 'falhou' });
      await aviso(casa, loja, 'confirmado', DIA_3, { destino: 'ifood' });
      await aviso(casa, loja, 'conferir_entrega', ONTEM);
      await aviso(casa, loja, 'atrasado', DIA_3);
      // A conta do atendente troca de fonte pelo relógio do banco (30 dias de respostas; antes, o contador do dia). As duas dizem o mesmo: a prova vale em qualquer data.
      for (const [dia, quantas] of [['2027-05-20', 2], ['2027-05-04', 3], ['2027-04-30', 4]] as const) {
        await b.inserir('atendente_dia', { ...t, canal: 'whatsapp', dia, respondidas: quantas });
        const em = `${dia}T14:00:00Z`;
        for (let i = 0; i < quantas; i++) await b.inserir('atendente_resposta', { tenant_id: casa.tenantId, conversa: 'c', chave: randomUUID(), msg: '{}', situacao: 'respondida', criado_em: em, respondida_em: em });
      }

      const tela = await ler(casa.presidente);
      expect(linha(tela, 'item')).toMatchObject({ mes: 1, hoje: 0, centavos: 1200 });
      expect(linha(tela, 'cpf')).toMatchObject({ mes: 1, hoje: 0, centavos: null });
      expect(linha(tela, 'andamento')).toMatchObject({ mes: 4, hoje: 3, abrir: null });
      expect(linha(tela, 'certo')).toMatchObject({ mes: 1, hoje: 0, ligado: true });
      // O aviso do atraso está desligado agora, mas saiu neste mês: aparece, e diz que está desligado.
      expect(linha(tela, 'atraso')).toMatchObject({ mes: 1, hoje: 0, ligado: false });
      expect(linha(tela, 'atende')).toMatchObject({ mes: 5, hoje: 2 });
      expect(tela.soma).toEqual({ cliente: 4 + 1 + 1 + 5, dinheiro: 1, nota: 1, assinada: 0, semContar: [] });
      // O que mexe com dinheiro vem primeiro, e o que não está ligado nem saiu não aparece.
      expect(tela.linhas.map((l) => l.tipo)).toEqual(['dinheiro', 'dinheiro', 'nota', 'cliente', 'cliente', 'cliente', 'cliente']);
      for (const some of ['cupom', 'euvi', 'marketing', 'story']) expect(linha(tela, some)).toBeUndefined();
    });

    it('as automáticas, o story, o "eu vi" e o cupom: o gerente só vê o que é da loja dele', async () => {
      const casa = await b.novaCasa(2);
      const [a, outra] = casa.lojas.map((l) => l.id);
      const e = { tenant_id: casa.tenantId };
      await b.inserir('relacionamento_config', { ...e, max_por_dia: 10, cashback_ativo: true });
      const manda = (loja: string | null, em: string, status = 'enviado') =>
        b.inserir('relacionamento_envio', { ...e, unidade_id: loja, tipo: 'cashback', chave_telefone: randomUUID().slice(0, 8), referencia: randomUUID(), telefone: '11900000000', dia: em.slice(0, 10), status, enviado_em: status === 'enviado' ? em : null, criado_em: em });
      await manda(a, HOJE_CEDO);
      for (let i = 0; i < 9; i++) await manda(outra, HOJE_CEDO);
      await manda(outra, DIA_3);
      await manda(a, DIA_3, 'falha');
      const cardapio = await b.inserir('cardapio_config', { ...e, unidade_id: outra, token: randomUUID().slice(0, 12), ativo: true });
      const ig = randomUUID().slice(0, 12);
      await b.inserir('instagram_conta', { ...e, ig_user_id: ig, token_cifrado: 'x', cardapio_id: cardapio.id, marcacao_story: true });
      const marcou = (o: Record<string, unknown>) => b.inserir('instagram_marcacao', { ...e, ig_user_id: ig, tipo: 'story', origem_id: randomUUID(), estado: 'agradecida', marcado_em: ONTEM, respondido_em: ONTEM, ...o });
      await marcou({});
      await marcou({ tipo: 'post' });
      await marcou({ estado: 'sem_acao', respondido_em: null });
      await b.inserir('nota_compra_ciencia', { ...e, ligada: true });
      const compra = await b.inserir('nota_compra', { ...e, unidade_id: a, chave: String(Date.now()).padStart(44, '4'), cnpj_destinatario: '00000000000000', ciencia_em: ONTEM });
      await b.inserir('nota_compra_resposta', { ...e, unidade_id: a, nota_id: compra.id, tipo: 'ciencia', tipo_evento: '210210', origem: 'automatica', situacao: 'registrada', registrada_em: ONTEM });
      const token = await b.inserir('integracao_token_loja', {
        ...e, unidade_id: a, cliente: 'liame', prefixo: `rgm_it_${randomUUID().slice(0, 6)}`, token_hash: randomUUID().replace(/-/g, '').padEnd(64, '0'), escopos: '{cupons.criar}', autorizado_via: 'autorizacao_loja', autorizado_por: casa.presidente.colaboradorId,
      });
      await b.inserir('integracao_cupom', { ...e, unidade_id: a, cupom_id: randomUUID(), cliente: 'liame', token_id: token.id, criado_em: ONTEM });

      const tela = await ler(casa.presidente);
      expect(linha(tela, 'marketing')).toMatchObject({ mes: 11, hoje: 10, de: 10, cheio: { titulo: 'O limite de hoje chegou', texto: 'Hoje não sai mais nenhuma.' }, limite: 'Até 10 por dia' });
      expect(linha(tela, 'story')).toMatchObject({ mes: 1, hoje: 0 });
      expect(linha(tela, 'euvi')).toMatchObject({ mes: 1, hoje: 0, tipo: 'nota' });
      expect(linha(tela, 'cupom')).toMatchObject({ mes: 1, hoje: 0, centavos: null });

      const gerente = await b.pessoa(casa, 'gerente', { loja: a });
      const dele = await ler(gerente);
      expect(dele).toMatchObject({ nivel: 'gerente', onde: casa.lojas[0].nome });
      // O limite das automáticas é da empresa inteira: na loja dele, "1 de 10" seria mentira.
      expect(linha(dele, 'marketing')).toMatchObject({ mes: 1, hoje: 1, de: null, cheio: null });
      expect(linha(dele, 'story')).toMatchObject({ mes: 0 });
      expect(linha(dele, 'euvi')).toBeUndefined();
      expect(linha(dele, 'cupom')).toBeUndefined();
      expect(dele.linhas.every((l) => l.centavos === null)).toBe(true);
    });

    it('a conta que falhou diz que falhou, e a que ninguém registra não vira zero: as outras continuam', async () => {
      const casa = await b.novaCasa(1);
      await cancelado(casa, casa.lojas[0].id, HOJE_CEDO);
      const db: any = b.app.get(DRIZZLE, { strict: false });
      const original = db.execute.bind(db);
      const cai = (parte: string, code: string) =>
        jest.spyOn(db, 'execute').mockImplementation((...a: any[]) => (JSON.stringify(a[0]?.queryChunks ?? '').includes(parte) ? Promise.reject(Object.assign(new Error('caiu'), { code })) : original(...a)));
      const caiu = cai('from pedido_envio', '57014');
      try {
        const t = await ler(casa.presidente);
        expect(linha(t, 'andamento')).toMatchObject({ conta: 'erro', mes: null, hoje: null });
        expect(linha(t, 'cancela')).toMatchObject({ conta: 'contado', mes: 1 });
        expect(t.soma.semContar).toContain('Contar o andamento do pedido');
      } finally {
        caiu.mockRestore();
      }
      const semRegistro = cai('from pedido_envio', '42P01');
      try {
        expect(linha(await ler(casa.presidente), 'andamento')).toMatchObject({ conta: 'nao', mes: null, hoje: null });
      } finally {
        semRegistro.mockRestore();
      }
    });

    it('pela porta: poucas consultas, e o gerente sem loja no cadastro não vê a conta da empresa', async () => {
      const casa = await b.novaCasa(2);
      const { valor, consultas } = await b.contar(() => naPorta(b).sozinho(casa.presidente));
      expect(valor).toMatchObject({ nivel: 'presidente' });
      expect(consultas).toBeLessThanOrEqual(26);
      const solto = await b.pessoa(casa, 'gerente', { loja: null });
      const dele: any = await naPorta(b).sozinho(solto).catch((e: any) => e.getStatus());
      if (dele !== 403) expect(dele).toMatchObject({ linhas: [], soma: { cliente: 0, dinheiro: 0, nota: 0, assinada: 0 } });
    });
  });
}
