import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { juntarNaGravacao } from '../../../common/juntar-na-gravacao';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { SCHEMA } from '../../prazos-pessoas/banco-dos-prazos.teste-spec';
import { AGORA, HOJE, naLoja, recusaDe, type BancoDasAvaliacoes, type QuemMexe } from '../banco-das-avaliacoes.teste-spec';
import { barreira } from '../pecas-da-resposta.teste-spec';
import { cadastroDaPessoa } from '../../../common/cadastro-da-pessoa';
import { comCardapio, comClube, comLimite, comWhatsapp, falou, LIMITE, PecasDaDesculpa, pessoa, type PessoaDoTeste } from './cenario-dos-problemas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// MANDAR A DESCULPA (RC3), contra o banco: o limite que nunca passa, uma desculpa só por pessoa, o PIN quando há brinde, o que acontece com o que
// o WhatsApp diz, e o botão antigo do Atendimento gastando o mesmo limite.

const PIN = '482913';
const TEXTO = 'Oi, Helena. O seu pedido demorou, e a culpa foi nossa. Desculpe.';

export function provaDaDesculpa(banco: BancoDasAvaliacoes): void {
  const { T } = banco;
  let quem: QuemMexe;
  let p: PecasDaDesculpa;
  let produtos: Record<string, string>;
  let log: string[];

  const gaveta = (id: string, u: AuthUser): Promise<any> => p.problemas.detalhe(u, u.unidadeId ?? null, id);
  /** O toque como a tela o faz: com a versão e o brinde que ela mostrou. `brinde: ''` manda só a desculpa. */
  const mandar = async (x: PessoaDoTeste, o: { u?: AuthUser; brinde?: string; pin?: string | null; pedido?: string; versao?: number; texto?: string; paga?: boolean; marca?: string } = {}): Promise<any> => {
    const { u = quem.gerente, paga = false } = o;
    const g = await gaveta(x.pedidoId, u);
    const trocas = o.brinde ? (await p.problemas.trocas(u, u.unidadeId ?? null, x.pedidoId)).itens : [];
    const b = o.brinde === undefined ? g.junto?.brinde : (trocas.find((y) => y.chave === o.brinde) ?? (o.brinde ? { chave: o.brinde, marca: '0'.repeat(16) } : null));
    const pin = o.pin === undefined ? (b ? PIN : undefined) : (o.pin ?? undefined);
    return p.desculpa.mandar(u, u.unidadeId ?? null, x.pedidoId, {
      pedido: o.pedido ?? randomUUID(), versao: o.versao ?? g.versao, texto: paga ? '' : (o.texto ?? TEXTO), brinde: b?.chave ?? '', marca: o.marca ?? b?.marca ?? '', paga, ...(pin === undefined ? {} : { pin }),
    });
  };
  const livro = (): Promise<any[]> =>
    banco.q(`select pedido_id::text as pedido, caso_id::text as caso, situacao, compensacao, brinde_nome as nome, valor_centavos as valor, vale_ate::text as "valeAte", via, custo_milesimos as custo, dia::text as dia,
                    dada_por::text as "porId", dada_por_nome as por, cupom_id::text as cupom, direito_id::text as direito, wamid, falha from avaliacao_desculpa where tenant_id = $1 order by dada_em, id`, [T]);
  const cupons = (): Promise<any[]> =>
    banco.q(`select c.id::text as id, c.codigo, c.tipo, c.valor::float8 as valor, c.ativo, c.max_usos as usos, c.validade::text as validade, r.chave_telefone as chave from cupom c join cupom_regra r on r.cupom_id = c.id where c.tenant_id = $1 order by c.codigo`, [T]);
  const errosDoPin = async (u: AuthUser): Promise<number> => Number((await banco.q(`select erros from avaliacao_pin where colaborador_id = $1`, [u.colaboradorId]))[0]?.erros ?? 0);

  describe('mandar a desculpa', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
      p = new PecasDaDesculpa(banco);
      await comWhatsapp(banco);
      produtos = await comCardapio(banco);
      for (const u of [quem.presidente, quem.gerente, quem.gerenteDoNorte]) await banco.comPin(u, PIN);
      log = [];
      for (const nivel of ['warn', 'error', 'log'] as const) jest.spyOn(Logger.prototype, nivel).mockImplementation((m: any) => void log.push(String(m)));
    });
    afterEach(() => {
      jest.restoreAllMocks();
      // Nem o texto, nem o PIN, nem o telefone de ninguém no log.
      expect(log.join('\n')).not.toMatch(/a culpa foi nossa|482913|2198766/);
    });

    it('com o pudim: o cupom é só dela, a mensagem leva o código e a validade, e fica escrito quem deu', async () => {
      await comLimite(banco);
      const x = await pessoa(banco, banco.centro, { nome: 'Helena' });
      const g = await mandar(x);
      expect(g).toMatchObject({ sit: 'mandada', versao: 2, topo: { titulo: 'Ainda não voltou', texto: 'O brinde vale até 13/02.' }, desculpa: { situacao: 'mandada', brinde: 'Pudim da casa', valor: null, valeAte: '2027-02-13', via: 'conversa', por: 'Gil Gerente', dia: HOJE } });
      const [c] = await cupons();
      expect(c).toMatchObject({ codigo: expect.stringMatching(/^VALE/), tipo: 'valor', valor: 14, ativo: true, usos: 1, validade: '2027-02-13', chave: x.telefone });
      expect(p.zap.mandadas).toEqual([
        { numero: `55${x.telefone}`, texto: `${TEXTO}\n\nNo próximo pedido, tem pudim da casa por nossa conta: use o cupom ${c.codigo} no cardápio e saem R$\u00a014,00 do total. Vale até 13/02.`, por: quem.gerente.colaboradorId },
      ]);
      expect(await livro()).toEqual([
        { pedido: x.pedidoId, caso: null, situacao: 'mandada', compensacao: 'cupom', nome: 'Pudim da casa', valor: 1400, valeAte: '2027-02-13', via: 'conversa', custo: 0, dia: HOJE, porId: quem.gerente.colaboradorId, por: 'Gil Gerente', cupom: c.id, direito: null, wamid: 'wamid.teste-1', falha: null },
      ]);
      const [t] = await banco.trilha('avaliacao_desculpa_mandada', quem.gerente);
      expect(t).toMatchObject({ detalhe: { motivo: 'atraso', junto: 'cupom', valor_centavos: 1400, via: 'conversa', confirmada: true }, loja: banco.centro.id });
      expect(JSON.stringify(t)).not.toMatch(/Desculpe|Helena|2198766|VALE/);
    });

    it('sem limite definido, ou sem querer brinde: sai só a desculpa, com um toque e sem PIN', async () => {
      const x = await pessoa(banco, banco.centro);
      const foi = await mandar(x);
      expect([foi.sit, foi.desculpa.brinde, foi.topo.texto, p.zap.mandadas.map((m) => m.texto), (await cupons()).length]).toEqual(['mandada', null, 'A desculpa foi sem brinde.', [TEXTO], 0]);
      // Forçar um brinde sem limite não passa.
      const y = await pessoa(banco, banco.centro);
      await recusaDe(mandar(y, { brinde: `cupom:${produtos.pudim}`, pin: PIN }), 'NAO_CABE');
      await comLimite(banco);
      await mandar(y, { brinde: '' });
      expect((await livro()).map((l) => [l.compensacao, l.valor])).toEqual([['nada', 0], ['nada', 0]]);
      expect([await errosDoPin(quem.gerente), (await cupons()).length]).toEqual([0, 0]);
      // O PIN sem brinde é engano de quem chamou.
      await recusaDe(mandar(await pessoa(banco, banco.centro), { brinde: '', pin: PIN }), 'VALIDATION_ERROR');
    });

    it('o PIN: errado não manda nem gasta o limite; certo, sai', async () => {
      await comLimite(banco);
      const x = await pessoa(banco, banco.centro);
      jest.spyOn(AuditoriaService.prototype, 'registrar').mockResolvedValue(undefined as any);
      const e = await recusaDe(mandar(x, { pin: '000000' }), 'PIN_ERRADO');
      expect([e.details.restam, await errosDoPin(quem.gerente), p.zap.mandadas, await livro(), await cupons()]).toEqual([4, 1, [], [], []]);
      await recusaDe(mandar(x, { pin: null }), 'PIN_FORMATO');
      expect((await mandar(x)).sit).toBe('mandada');
    });

    describe('o limite nunca passa', () => {
      it('por problema, por pessoa, por dia e por mês, cada um com o seu porquê; o gerente lê sem valor', async () => {
        await comLimite(banco, { dia: 4000, mes: 20000 });
        const porQue = async (x: PessoaDoTeste, u = quem.gerente) => (await gaveta(x.pedidoId, u)).junto;
        await recusaDe(mandar(await pessoa(banco, banco.centro), { brinde: `cupom:${produtos.batata}` }), 'BRINDE_MUDOU');
        const a = await pessoa(banco, banco.centro, { telefone: '21987660001' });
        await mandar(a);
        // A mesma pessoa, noutro pedido: só depois de 30 dias.
        const outro = await pessoa(banco, banco.centro, { telefone: null });
        await banco.q(`update pedido_externo set cliente_id = $2, cliente_telefone = '(21) 98766-0001' where id = $1`, [outro.pedidoId, a.clienteId]);
        expect(await porQue(outro)).toEqual({ brinde: null, porQue: 'Esta pessoa já ganhou um brinde há pouco. O próximo pode ir a partir de 13/02.' });
        await recusaDe(mandar(outro, { brinde: `cupom:${produtos.suco}`, pin: PIN }), 'NAO_CABE');
        // 14,00 + 14,00 = 28,00 dos 40,00 do dia: o pudim e o suco não cabem mais, e o refrigerante cabe.
        await mandar(await pessoa(banco, banco.centro));
        const b = await pessoa(banco, banco.centro);
        expect(((await p.problemas.trocas(quem.gerente, banco.centro.id, b.pedidoId)) as any).itens.map((x: any) => x.nome)).toEqual(['Refrigerante lata', 'Suco de laranja']);
        await mandar(b, { brinde: `cupom:${produtos.suco}` });
        const c = await pessoa(banco, banco.centro);
        expect(await porQue(c)).toEqual({ brinde: null, porQue: 'O limite de hoje desta loja acabou.' });
        // O dia é de cada loja; o mês é da empresa inteira.
        const doNorte = await pessoa(banco, banco.norte);
        expect((await porQue(doNorte, quem.gerenteDoNorte)).brinde.nome).toBe('Pudim da casa');
        await banco.novo('avaliacao_desculpa', { tenant_id: T, unidade_id: banco.norte.id, pedido_id: randomUUID(), tentativa: randomUUID(), situacao: 'incerta', compensacao: 'premio', brinde_nome: 'x', valor_centavos: 15500, dia: '2027-01-03' });
        expect(await porQue(doNorte, quem.gerenteDoNorte)).toEqual({ brinde: null, porQue: 'O limite do mês acabou.' });
        // Sem brinde, a desculpa sai do mesmo jeito.
        expect((await mandar(c)).desculpa.brinde).toBeNull();
        expect(semSorteio(await gaveta(c.pedidoId, quem.gerente))).not.toMatch(/R\$|4000|20000/);
        // O que falhou no envio não conta, e o mês que vem começa do zero.
        await banco.q(`update avaliacao_desculpa set situacao = 'falhou' where valor_centavos = 15500`);
        expect((await porQue(doNorte, quem.gerenteDoNorte)).brinde.nome).toBe('Pudim da casa');
      });

      it('dois gerentes no último valor do mês, ao mesmo tempo: um dá, o outro ouve que acabou', async () => {
        await comLimite(banco, { dia: 4000, mes: 20000 });
        // Cabe um pudim só.
        await banco.novo('avaliacao_desculpa', { tenant_id: T, unidade_id: null, pedido_id: randomUUID(), tentativa: randomUUID(), situacao: 'mandada', compensacao: 'premio', brinde_nome: 'x', valor_centavos: 20000 - 1400, dia: '2027-01-02' });
        const [a, b] = [await pessoa(banco, banco.centro), await pessoa(banco, banco.norte)];
        // Os dois já passaram pela conferência e pelo PIN quando a transação começa.
        const juntos = barreira(2);
        const conferir = p.pin.conferir.bind(p.pin);
        jest.spyOn(p.pin, 'conferir').mockImplementation(async (...x) => {
          await conferir(...x);
          await juntos();
        });
        const pudim = { brinde: `cupom:${produtos.pudim}` };
        const r = await Promise.allSettled([mandar(a, pudim), mandar(b, { ...pudim, u: quem.gerenteDoNorte })]);
        expect(r.map((y) => y.status).sort()).toEqual(['fulfilled', 'rejected']);
        const recusa = (r.find((y) => y.status === 'rejected') as PromiseRejectedResult).reason.getResponse();
        expect([recusa.code, recusa.message]).toEqual(['NAO_CABE', 'O limite do mês acabou.']);
        const [{ soma }] = await banco.q(`select sum(valor_centavos)::int as soma from avaliacao_desculpa where tenant_id = $1 and situacao <> 'falhou'`, [T]);
        expect([soma, p.zap.mandadas.length, (await cupons()).length]).toEqual([20000, 1, 1]);
      });

      it('a mesma pessoa em dois pedidos, ao mesmo tempo: um brinde só', async () => {
        await comLimite(banco);
        const a = await pessoa(banco, banco.centro, { telefone: '21987660002' });
        const b = await pessoa(banco, banco.centro, { telefone: null });
        await banco.q(`update pedido_externo set cliente_id = $2, cliente_telefone = '5521987660002' where id = $1`, [b.pedidoId, a.clienteId]);
        const juntos = barreira(2);
        const conferir = p.pin.conferir.bind(p.pin);
        jest.spyOn(p.pin, 'conferir').mockImplementation(async (...x) => {
          await conferir(...x);
          await juntos();
        });
        const r = await Promise.allSettled([mandar(a), mandar(b, { u: quem.presidente })]);
        expect(r.filter((y) => y.status === 'fulfilled')).toHaveLength(1);
        expect((r.find((y) => y.status === 'rejected') as PromiseRejectedResult).reason.getResponse()).toMatchObject({ code: 'NAO_CABE', details: { motivo: 'cliente' } });
        expect([p.zap.mandadas.length, (await cupons()).length]).toEqual([1, 1]);
      });
    });

    describe('uma desculpa só', () => {
      it('o mesmo toque de novo devolve o que o primeiro fez; com outro texto ou outro brinde, é recusado', async () => {
        await comLimite(banco);
        const x = await pessoa(banco, banco.centro);
        const pedido = randomUUID();
        const uma = await mandar(x, { pedido });
        const brinde = `cupom:${produtos.pudim}`;
        const deNovo = { pedido, versao: 0, texto: ` ${TEXTO} `, brinde, marca: '0'.repeat(16), paga: false, pin: '000000' };
        expect(await p.desculpa.mandar(quem.gerente, banco.centro.id, x.pedidoId, deNovo)).toEqual(uma);
        await recusaDe(p.desculpa.mandar(quem.gerente, banco.centro.id, x.pedidoId, { ...deNovo, texto: 'Outra mensagem qualquer.' }), 'PEDIDO_USADO');
        await recusaDe(p.desculpa.mandar(quem.gerente, banco.centro.id, x.pedidoId, { ...deNovo, brinde: '' }), 'PEDIDO_USADO');
        const y = await pessoa(banco, banco.centro);
        await recusaDe(p.desculpa.mandar(quem.gerente, banco.centro.id, y.pedidoId, deNovo), 'PEDIDO_USADO');
        // Outro toque, com a tela já velha e depois com a nova.
        await recusaDe(p.desculpa.mandar(quem.gerente, banco.centro.id, x.pedidoId, { ...deNovo, pedido: randomUUID() }), 'PROBLEMA_MUDOU');
        const e = await recusaDe(p.desculpa.mandar(quem.gerente, banco.centro.id, x.pedidoId, { ...deNovo, pedido: randomUUID(), versao: uma.versao }), 'JA_MANDADA');
        expect(e.details.problema.sit).toBe('mandada');
        expect([p.zap.mandadas.length, (await cupons()).length, (await livro()).length, await errosDoPin(quem.gerente)]).toEqual([1, 1, 1, 0]);
      });

      it('dois toques ao mesmo tempo, o mesmo ou de pessoas diferentes: uma mensagem, um cupom', async () => {
        await comLimite(banco);
        const x = await pessoa(banco, banco.centro);
        const pedido = randomUUID();
        const iguais = await Promise.allSettled([mandar(x, { pedido }), mandar(x, { pedido })]);
        expect(iguais.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
        expect([p.zap.mandadas.length, (await cupons()).length]).toEqual([1, 1]);
        const y = await pessoa(banco, banco.centro);
        const juntos = barreira(2);
        const conferir = p.pin.conferir.bind(p.pin);
        jest.spyOn(p.pin, 'conferir').mockImplementation(async (...a) => {
          await conferir(...a);
          await juntos();
        });
        const r = await Promise.allSettled([mandar(y), mandar(y, { u: quem.presidente })]);
        expect(r.map((z) => z.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect(['PROBLEMA_MUDOU', 'JA_MANDADA', 'NAO_CABE']).toContain((r.find((z) => z.status === 'rejected') as PromiseRejectedResult).reason.getResponse().code);
        expect([p.zap.mandadas.length, (await cupons()).length, (await livro()).length]).toEqual([2, 2, 2]);
      });

      describe('a pessoa ainda sem cadastro', () => {
        const INSERE = /^\s*insert\s+into\s+cliente\s*\(/i;
        const cadastros = (telefone: string) => banco.q(`select id::text as id from cliente where tenant_id = $1 and telefone = $2`, [T, telefone]);

        it('dois caminhos a cadastram no mesmo instante: fica um cadastro só, e os dois recebem o mesmo', async () => {
          const telefone = '21987665501';
          const soltar = juntarNaGravacao(banco.pool, 'cliente', 2, 5000, INSERE);
          try {
            const o = { chave: telefone, nome: 'Helena', telefone };
            const [a, b] = await Promise.all([cadastroDaPessoa(banco.db as any, T, o), cadastroDaPessoa(banco.db as any, T, o)]);
            expect([b, await cadastros(telefone)]).toEqual([a, [{ id: a }]]);
          } finally {
            soltar();
          }
        });

        it('um pedido novo dela chega bem no meio da desculpa: a mensagem sai, com o cupom no cadastro que ele criou', async () => {
          await comLimite(banco);
          const x = await pessoa(banco, banco.centro);
          await banco.q(`update pedido_externo set cliente_id = null where id = $1`, [x.pedidoId]);
          await banco.q(`delete from cliente where id = $1`, [x.clienteId]);
          let doPedido = '';
          const conectar = banco.pool.connect.bind(banco.pool) as (volta?: any) => any;
          // O `pool.query` pede a conexão com uma função de volta: esse segue como é, só a transação interessa aqui.
          jest.spyOn(banco.pool, 'connect').mockImplementation(((volta?: any) => (volta ? conectar(volta) : daTransacao())) as any);
          const daTransacao = async () => {
            const c = await conectar();
            if (!c.query.trocada) {
              const query = c.query.bind(c);
              c.query = Object.assign(async (...a: any[]) => {
                if (!doPedido && INSERE.test(a[0]?.text ?? a[0])) doPedido = await banco.novo('cliente', { tenant_id: T, nome: 'Helena', telefone: x.telefone });
                return query(...a);
              }, { trocada: true });
            }
            return c;
          };
          expect((await mandar(x)).sit).toBe('mandada');
          expect([doPedido, await cadastros(x.telefone)]).toEqual([expect.stringMatching(/-/), [{ id: doPedido }]]);
          expect(await banco.q(`select cliente_id::text as cliente from cupom_regra where tenant_id = $1`, [T])).toEqual([{ cliente: doPedido }]);
          expect([p.zap.mandadas.length, (await livro()).length]).toEqual([1, 1]);
        });
      });

      it('nada fica travado enquanto a mensagem viaja: o limite do outro anda', async () => {
        await comLimite(banco);
        const [x, y] = [await pessoa(banco, banco.centro), await pessoa(banco, banco.centro)];
        let outro: any;
        p.zap.noMeio = async () => {
          p.zap.noMeio = null;
          outro = await mandar(y, { u: quem.presidente });
        };
        expect([(await mandar(x)).sit, outro.sit]).toEqual(['mandada', 'mandada']);
        // Só as conexões deste arquivo (o nome que o pool dele usa): no GitHub, outros arquivos dividem o mesmo banco (ERR-1946).
        const [{ n }] = await banco.admin.query(`select count(*)::int as n from pg_stat_activity where application_name = $1 and state = 'idle in transaction'`, [SCHEMA]).then((r) => r.rows);
        expect(n).toBe(0);
      });
    });

    describe('o que o WhatsApp respondeu', () => {
      beforeEach(() => comLimite(banco));

      it('recusou: não conta como dada, o cupom se desliga, o limite volta, e dá para mandar de novo', async () => {
        const x = await pessoa(banco, banco.centro);
        p.zap.diz = 'recusa';
        const g = await mandar(x);
        expect(g).toMatchObject({ sit: 'mandar', desculpa: null, naoSaiu: { dia: HOJE, hora: '10:00', motivo: 'O WhatsApp não aceitou a mensagem.' }, junto: { brinde: { nome: 'Pudim da casa' } }, versao: 2 });
        expect([(await livro()).map((l) => l.situacao), (await cupons()).map((c) => c.ativo)]).toEqual([['falhou'], [false]]);
        expect((await p.problemas.tela(quem.presidente, null)).limite).toMatchObject({ valores: { saiuNoMes: 0 }, quemDeu: [] });
        expect((await banco.trilha('avaliacao_desculpa_nao_saiu', quem.gerente))[0].detalhe).toMatchObject({ confirmada: false });
        p.zap.diz = 'ok';
        expect((await mandar(x)).sit).toBe('mandada');
        expect((await cupons()).map((c) => c.ativo).sort()).toEqual([false, true]);
      });

      it.each(['cai', 'sem resposta'] as const)('%s: conta como dada até a pessoa dizer que não chegou, e nunca vai duas vezes', async (diz) => {
        p.zap.diz = diz;
        const [x, y] = [await pessoa(banco, banco.centro), await pessoa(banco, banco.centro)];
        const g = await mandar(x);
        expect(g).toMatchObject({ sit: 'mandada', incerta: true, topo: { tom: 'warn', titulo: 'O WhatsApp não confirmou' }, desculpa: { situacao: 'incerta' } });
        await recusaDe(mandar(x, { brinde: '' }), 'JA_MANDADA');
        expect((await p.desculpa.chegou(quem.gerente, banco.centro.id, x.pedidoId, { versao: g.versao, chegou: true })).desculpa!.situacao).toBe('mandada');
        const h = await mandar(y);
        const nao = await p.desculpa.chegou(quem.gerente, banco.centro.id, y.pedidoId, { versao: h.versao, chegou: false });
        expect([nao.sit, nao.naoSaiu!.motivo]).toEqual(['mandar', 'A loja olhou a conversa: não chegou.']);
        await recusaDe(p.desculpa.chegou(quem.gerente, banco.centro.id, y.pedidoId, { versao: nao.versao, chegou: false }), 'NAO_SE_APLICA');
        expect((await livro()).map((l) => l.situacao).sort()).toEqual(['falhou', 'mandada']);
      });

      it('a rotina: a que o servidor deixou pela metade vira "sem confirmação"; a que a Meta recusou depois devolve o brinde, a não ser que ele já tenha sido usado', async () => {
        const [x, y, z] = [await pessoa(banco, banco.centro), await pessoa(banco, banco.centro), await pessoa(banco, banco.centro)];
        for (const a of [x, y, z]) await mandar(a);
        await banco.q(`update avaliacao_desculpa set situacao = 'mandando', wamid = null where pedido_id = $1`, [x.pedidoId]);
        const saida = (w: string, status: string) => banco.novo('whatsapp_mensagem', { tenant_id: T, telefone: '5521987660009', direcao: 'saida', wamid: w, status });
        await saida('wamid.teste-2', 'failed');
        await saida('wamid.teste-3', 'failed');
        const [dela] = await banco.q(`select cupom_id::text as id from avaliacao_desculpa where pedido_id = $1`, [z.pedidoId]);
        await banco.novo('cupom_uso', { tenant_id: T, cupom_id: dela.id, cliente_id: z.clienteId, telefone: z.telefone });
        const volta = (ms: number) => p.rotina.volta(AGORA.getTime() + ms, T);
        expect(await volta(60_000)).toEqual({ semConfirmacao: 0, devolvidas: 1 });
        expect(await volta(3 * 60_000)).toEqual({ semConfirmacao: 1, devolvidas: 0 });
        expect(await volta(4 * 60_000)).toEqual({ semConfirmacao: 0, devolvidas: 0 });
        const agora = new Map((await livro()).map((l) => [l.pedido, l.situacao]));
        expect([x, y, z].map((a) => agora.get(a.pedidoId))).toEqual(['incerta', 'falhou', 'mandada']);
        expect((await gaveta(y.pedidoId, quem.gerente)).naoSaiu.motivo).toBe('O WhatsApp não entregou a mensagem.');
        // Desligada, a rotina não mexe em nada.
        await banco.q(`update avaliacao_desculpa set situacao = 'mandando' where pedido_id = $1`, [z.pedidoId]);
        delete process.env.AVALIACOES_COM_RESPOSTA;
        try {
          expect(await volta(9 * 60_000)).toEqual({ semConfirmacao: 0, devolvidas: 0 });
        } finally {
          process.env.AVALIACOES_COM_RESPOSTA = '1';
        }
      });
    });

    it('o texto: curto, comprido, com valor ou prometendo brinde não sai; o de verdade sai como foi escrito', async () => {
      const x = await pessoa(banco, banco.centro);
      for (const [texto, motivo] of [['Oi.', 'curta'], ['x'.repeat(601), 'comprida'], ['Desculpe. Na próxima você tem 20% de desconto.', 'oferta'], ['Desculpe. Eu te devolvo R$ 20,00 no Pix.', 'oferta'], ['Desculpe. O próximo lanche é grátis.', 'oferta']] as const) {
        const e = await recusaDe(mandar(x, { texto }), 'TEXTO_RECUSADO');
        expect(e.details.motivo).toBe(motivo);
      }
      expect([p.zap.mandadas, await livro()]).toEqual([[], []]);
      const meu = '  Oi!\nFoi erro nosso, de verdade.  ';
      await mandar(x, { texto: meu });
      expect(p.zap.mandadas[0].texto).toBe(meu.trim());
    });

    it('a pessoa, a conversa ou o preço mudaram entre a tela e o toque: nada sai, e a recusa diz como está', async () => {
      await comLimite(banco);
      const conferir = await pessoa(banco, banco.centro, { motivo: 'faltou' });
      await recusaDe(mandar(conferir, { brinde: '' }), 'FALTA_CONFERIR');
      const saiu = await pessoa(banco, banco.centro);
      await banco.novo('marketing_optout', { tenant_id: T, telefone: saiu.telefone });
      await recusaDe(mandar(saiu, { brinde: '' }), 'NAO_VAI');
      const x = await pessoa(banco, banco.centro);
      const { marca } = (await gaveta(x.pedidoId, quem.gerente)).junto.brinde;
      await banco.q(`update produto set preco_cardapio = 14.50 where id = $1`, [produtos.pudim]);
      await recusaDe(mandar(x, { brinde: `cupom:${produtos.pudim}`, marca }), 'BRINDE_MUDOU');
      await banco.q(`update produto set ativo = false where id = $1`, [produtos.pudim]);
      await recusaDe(mandar(x, { brinde: `cupom:${produtos.pudim}`, marca }), 'BRINDE_MUDOU');
      // A conversa fechou com a gaveta aberta: o toque de graça não vira pago sem a pessoa ver o preço.
      jest.setSystemTime(new Date('2027-01-15T00:21:00Z'));
      await recusaDe(mandar(x, { brinde: '' }), 'CONVERSA_FECHOU');
      await falou(banco, x.telefone, [HOJE, '21:20']);
      await recusaDe(mandar(x, { u: quem.presidente, paga: true }), 'CONVERSA_ABRIU');
      expect([p.zap.mandadas, p.zap.pagas, await livro()]).toEqual([[], [], []]);
    });

    describe('a conversa fechada: a mensagem paga', () => {
      const fechada = (o = {}) => pessoa(banco, banco.centro, { nome: 'priscila souza', pedido: '1187', dia: '2027-01-12', motivo: 'murcha', ...o });

      it('sai pelo modelo aprovado, só a desculpa, com o preço anotado; e o gerente pede ao presidente', async () => {
        await banco.novo('whatsapp_template', { tenant_id: T, nome: 'desculpa_do_pedido', categoria: 'UTILITY', idioma: 'pt_BR', corpo: 'x', status: 'aprovado' });
        await comLimite(banco);
        const x = await fechada();
        await recusaDe(mandar(x, { paga: true }), 'SO_PRESIDENTE');
        await recusaDe(p.desculpa.mandar(quem.presidente, null, x.pedidoId, { pedido: randomUUID(), versao: 0, texto: TEXTO, brinde: '', marca: '', paga: true }), 'VALIDATION_ERROR');
        await recusaDe(p.desculpa.mandar(quem.presidente, null, x.pedidoId, { pedido: randomUUID(), versao: 0, texto: '', brinde: `cupom:${produtos.pudim}`, marca: '0'.repeat(16), paga: true, pin: PIN }), 'SO_A_DESCULPA');
        const g = await mandar(x, { u: quem.presidente, paga: true });
        expect(g).toMatchObject({ sit: 'mandada', desculpa: { via: 'modelo', texto: null, brinde: null } });
        expect(p.zap.pagas).toEqual([{ numero: `55${x.telefone}`, modelo: 'desculpa_do_pedido', params: ['Priscila', '1187', 'A sua batata esperou demais para sair e chegou murcha.'] }]);
        expect((await livro())[0]).toMatchObject({ via: 'modelo', custo: 35, valor: 0, por: 'Paula Presidente' });
        expect(p.zap.mandadas).toEqual([]);
      });

      it('sem o texto liberado pela Meta não sai, e a tela diz em que pé está; o presidente pede a liberação', async () => {
        const x = await fechada();
        const e = await recusaDe(mandar(x, { u: quem.presidente, paga: true }), 'SEM_MODELO');
        expect([e.message, e.details]).toEqual(['O texto da mensagem paga ainda não foi liberado pela Meta.', { modelo: null }]);
        expect(await p.desculpa.pedirModelo(quem.presidente)).toEqual({ modelo: 'pendente' });
        await recusaDe(p.desculpa.pedirModelo(quem.gerente), 'SO_PRESIDENTE');
        expect(p.zap.pedidosDeModelo).toEqual(['desculpa_do_pedido']);
        for (const [status, diz] of [['pendente', /ainda está olhando/], ['rejeitado', /recusou/], ['pausado', /pausou/]] as const) {
          await banco.q(`delete from whatsapp_template where tenant_id = $1`, [T]);
          await banco.novo('whatsapp_template', { tenant_id: T, nome: 'desculpa_do_pedido', categoria: 'UTILITY', idioma: 'pt_BR', corpo: 'x', status });
          expect((await recusaDe(mandar(x, { u: quem.presidente, paga: true }), 'SEM_MODELO')).message).toMatch(diz);
        }
        expect(p.zap.pagas).toEqual([]);
      });

      it('os ajustes: "só você" tira do gerente até a de graça; sem "só com a conversa aberta", ele manda a paga', async () => {
        await banco.novo('whatsapp_template', { tenant_id: T, nome: 'desculpa_do_pedido', categoria: 'UTILITY', idioma: 'pt_BR', corpo: 'x', status: 'aprovado' });
        await comLimite(banco, { quemManda: 'presidente' });
        const x = await pessoa(banco, banco.centro);
        expect(await gaveta(x.pedidoId, quem.gerente)).toMatchObject({ podeMandar: false, podePedirAoPresidente: true });
        await recusaDe(mandar(x, { brinde: '' }), 'SO_PRESIDENTE');
        await banco.q(`update avaliacao_ajuste set quem_manda = 'gerente', so_conversa_aberta = false where tenant_id = $1`, [T]);
        const y = await fechada();
        expect((await gaveta(y.pedidoId, quem.gerente)).podeMandar).toBe(true);
        expect((await mandar(y, { paga: true })).sit).toBe('mandada');
      });
    });

    describe('o prêmio do Clube', () => {
      it('é o que já existe: a regra e a validade dele, o link pessoal e um cupom; só os de valor certo que cabem no limite', async () => {
        await comLimite(banco);
        const premios = await comClube(banco, p, quem.presidente, [{ nome: 'R$ 10 de volta', tipo: 'valor', valor: 10 }, { nome: '15% off', tipo: 'percentual', valor: 15 }, { nome: '20% até R$ 30', tipo: 'percentual', valor: 20, teto: 30 }, { nome: 'Frete grátis', tipo: 'fretegratis' }], { limite: 'mes1' });
        const x = await pessoa(banco, banco.centro);
        const g = await gaveta(x.pedidoId, quem.presidente);
        expect(g.junto.brinde).toMatchObject({ chave: `premio:${premios['R$ 10 de volta']}`, nome: 'R$ 10 de volta', valor: 1000, valeDias: 30 });
        expect((await p.problemas.trocas(quem.presidente, null, x.pedidoId)).itens.map((b) => b.nome)).toEqual(['R$ 10 de volta', 'Pudim da casa', 'Refrigerante lata', 'Suco de laranja']);
        await mandar(x);
        const [d] = await banco.q(`select ref, gatilho, codigo, chave_telefone as chave, id::text as id, cupom_id::text as cupom from clube_direito where tenant_id = $1`, [T]);
        expect(d).toMatchObject({ ref: x.pedidoId, gatilho: 'reclamacao', chave: x.telefone });
        expect(p.zap.mandadas[0].texto).toMatch(new RegExp(`^${TEXTO.replace(/[.]/g, '\\.')}\\n\\nTem um presente para o seu próximo pedido \\(R\\$ 10 de volta\\), que vale até \\d\\d/\\d\\d: \\S+/p/${d.codigo}$`));
        expect((await livro())[0]).toMatchObject({ compensacao: 'premio', valor: 1000, direito: d.id, cupom: d.cupom });
        // A regra do Clube também vale: um por mês para cada pessoa, mesmo com o limite daqui já liberado.
        await banco.q(`update avaliacao_ajuste set limite_cliente_dias = 1 where tenant_id = $1`, [T]);
        await banco.q(`update avaliacao_desculpa set dia = '2027-01-10' where tenant_id = $1`, [T]);
        await banco.q(`update clube_direito set criado_em = $2 where tenant_id = $1`, [T, naLoja('2027-01-10', '10:00')]);
        const y = await pessoa(banco, banco.centro, { telefone: null });
        await banco.q(`update pedido_externo set cliente_id = $2, cliente_telefone = $3 where id = $1`, [y.pedidoId, x.clienteId, x.telefone]);
        expect((await gaveta(y.pedidoId, quem.presidente)).junto.brinde.chave).toBe(`cupom:${produtos.pudim}`);
      });

      it('a mensagem recusada tira o prêmio que ninguém abriu', async () => {
        await comLimite(banco);
        await comClube(banco, p, quem.presidente, [{ nome: 'R$ 10 de volta', tipo: 'valor', valor: 10 }]);
        const x = await pessoa(banco, banco.centro);
        p.zap.diz = 'recusa';
        await mandar(x);
        expect([await banco.q(`select 1 from clube_direito where tenant_id = $1`, [T]), (await cupons()).map((c) => c.ativo)]).toEqual([[], [false]]);
        p.zap.diz = 'ok';
        expect((await mandar(x)).desculpa.brinde).toBe('R$ 10 de volta');
      });

      it('o botão "Mandar um prêmio de desculpas" do caso gasta o mesmo limite, e não dá dois', async () => {
        const premios = await comClube(banco, p, quem.presidente, [{ nome: 'R$ 10 de volta', tipo: 'valor', valor: 10 }, { nome: 'Frete grátis', tipo: 'fretegratis' }]);
        const doGerente = { tenantId: T, perfil: 'gerente', colaboradorId: quem.gerente.colaboradorId };
        const comCaso = () => pessoa(banco, banco.centro, { motivo: 'faltou', caso: { mensagem: 'veio sem a bebida', detalhe: JSON.stringify({ classificacao: { motivo: 'faltou', produtos: [] } }) } });
        // Sem limite, é o de sempre: os dois prêmios, e nada no livro.
        const antes = await comCaso();
        expect((await p.doCaso.estado(doGerente, antes.casoId!)).premios.map((x) => x.nome).sort()).toEqual(['Frete grátis', 'R$ 10 de volta']);
        await p.doCaso.mandar(doGerente, antes.casoId!, { premioId: premios['Frete grátis'] });
        expect(await livro()).toEqual([]);
        // E "Quem teve problema" sabe que a pessoa já foi atendida.
        expect(await gaveta(antes.pedidoId, quem.gerente)).toMatchObject({ sit: 'mandada', desculpa: { brinde: 'Frete grátis', por: null } });

        await comLimite(banco, { dia: 4000 });
        const x = await comCaso();
        expect(await p.doCaso.estado(doGerente, x.casoId!)).toMatchObject({ disponivel: true, premios: [{ nome: 'R$ 10 de volta' }] });
        await expect(p.doCaso.mandar(doGerente, x.casoId!, { premioId: premios['Frete grátis'] })).rejects.toThrow('Escolha um dos prêmios da lista.');
        await p.doCaso.mandar(doGerente, x.casoId!, { premioId: premios['R$ 10 de volta'] });
        expect(await livro()).toMatchObject([{ pedido: x.pedidoId, caso: x.casoId, situacao: 'mandada', compensacao: 'premio', valor: 1000, por: 'Gil Gerente', porId: quem.gerente.colaboradorId, dia: HOJE, via: null }]);
        expect((await p.problemas.tela(quem.presidente, null)).limite).toMatchObject({ valores: { saiuNoMes: 1000 }, quemDeu: [{ nome: 'Gil Gerente', valor: 1000, brindes: 1 }] });
        await recusaDe(p.desculpa.mandar(quem.gerente, banco.centro.id, x.pedidoId, { pedido: randomUUID(), versao: 0, texto: TEXTO, brinde: '', marca: '', paga: false }), 'JA_MANDADA');

        // O que saiu por lá conta aqui, e o que saiu por aqui conta lá.
        const y = await comCaso();
        await mandar(y, { brinde: '' });
        expect(await p.doCaso.estado(doGerente, y.casoId!)).toMatchObject({ disponivel: false, motivo: 'Este pedido já recebeu a desculpa da loja.' });
        await expect(p.doCaso.mandar(doGerente, y.casoId!, { premioId: premios['R$ 10 de volta'] })).rejects.toThrow('Este pedido já recebeu a desculpa da loja.');
        for (let i = 0; i < 2; i += 1) await mandar(await pessoa(banco, banco.centro), { brinde: `cupom:${produtos.pudim}` });
        const z = await comCaso();
        expect(await p.doCaso.estado(doGerente, z.casoId!)).toMatchObject({ disponivel: false, motivo: 'O limite de hoje desta loja acabou.' });
        // Desligada a peça, o botão volta a ser o de antes.
        delete process.env.AVALIACOES_COM_RESPOSTA;
        try {
          expect((await p.doCaso.estado(doGerente, z.casoId!)).premios).toHaveLength(2);
        } finally {
          process.env.AVALIACOES_COM_RESPOSTA = '1';
        }
      });

      it('os dois caminhos ao mesmo tempo, no último valor do dia: um só passa', async () => {
        const premios = await comClube(banco, p, quem.presidente, [{ nome: 'R$ 10 de volta', tipo: 'valor', valor: 10 }]);
        await comLimite(banco, { caso: 1500, dia: 4000 });
        await banco.novo('avaliacao_desculpa', { tenant_id: T, unidade_id: banco.centro.id, pedido_id: randomUUID(), tentativa: randomUUID(), situacao: 'mandada', compensacao: 'premio', brinde_nome: 'x', valor_centavos: 3000, dia: HOJE });
        const caso = await pessoa(banco, banco.centro, { motivo: 'faltou', caso: { mensagem: 'veio sem a bebida' } });
        const x = await pessoa(banco, banco.centro);
        const premio = `premio:${premios['R$ 10 de volta']}`;
        const r = await Promise.allSettled([p.doCaso.mandar({ tenantId: T, perfil: 'gerente', colaboradorId: quem.gerente.colaboradorId }, caso.casoId!, { premioId: premios['R$ 10 de volta'] }), mandar(x, { brinde: premio })]);
        expect(r.map((y) => y.status).sort()).toEqual(['fulfilled', 'rejected']);
        const [{ soma }] = await banco.q(`select sum(valor_centavos)::int as soma from avaliacao_desculpa where tenant_id = $1 and situacao <> 'falhou'`, [T]);
        expect([soma, (await banco.q(`select 1 from clube_direito where tenant_id = $1`, [T])).length]).toEqual([4000, 1]);
      });
    });

    describe('quanto a loja pode dar', () => {
      const novo = (o: any = {}) => ({ ...LIMITE, versao: 0, pin: PIN, ...o });

      it('só o presidente, com o PIN; fica escrito o antes e o depois', async () => {
        await recusaDe(p.desculpa.definirLimite(quem.gerente, novo()), 'SO_PRESIDENTE');
        expect(await p.desculpa.definirLimite(quem.presidente, novo())).toEqual({ limites: LIMITE, versao: 1 });
        // O mesmo toque de novo não grava outra vez nem pede o PIN.
        expect(await p.desculpa.definirLimite(quem.presidente, novo({ pin: '000000' }))).toEqual({ limites: LIMITE, versao: 1 });
        const mais = { ...LIMITE, caso: 2500 };
        expect(await p.desculpa.definirLimite(quem.presidente, novo({ ...mais, versao: 1 }))).toEqual({ limites: mais, versao: 2 });
        expect((await banco.trilha('avaliacao_limite_definido', quem.presidente)).map((t) => t.detalhe)).toEqual([{ antes: LIMITE, depois: mais }, { antes: null, depois: LIMITE }]);
        const e = await recusaDe(p.desculpa.definirLimite(quem.presidente, novo({ dia: 10000, versao: 1 })), 'AJUSTE_MUDOU');
        expect(e.details.ajuste.limites).toEqual(mais);
      });

      it('dois ao mesmo tempo: um grava, e o outro sabe; o PIN errado não muda nada', async () => {
        const r = await Promise.allSettled([p.desculpa.definirLimite(quem.presidente, novo()), p.desculpa.definirLimite(quem.presidente, novo({ mes: 80000 }))]);
        expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
        const [{ versao }] = await banco.q(`select versao from avaliacao_ajuste where tenant_id = $1`, [T]);
        expect(versao).toBe(1);
        jest.spyOn(AuditoriaService.prototype, 'registrar').mockResolvedValue(undefined as any);
        await recusaDe(p.desculpa.definirLimite(quem.presidente, novo({ caso: 1000, versao: 1, pin: '000000' })), 'PIN_ERRADO');
        expect((await banco.q(`select versao from avaliacao_ajuste where tenant_id = $1`, [T]))[0].versao).toBe(1);
      });
    });

    it('desligada, nada é lido, gravado nem mandado', async () => {
      const x = await pessoa(banco, banco.centro);
      delete process.env.AVALIACOES_COM_RESPOSTA;
      try {
        for (const f of [
          () => p.problemas.tela(quem.presidente, null), () => p.problemas.detalhe(quem.presidente, null, x.pedidoId), () => p.problemas.conferir(quem.presidente, null, x.pedidoId, { versao: 0, resposta: 'saiu_sem' }),
          () => p.desculpa.mandar(quem.presidente, null, x.pedidoId, { pedido: randomUUID(), versao: 0, texto: TEXTO, brinde: '', marca: '', paga: false }), () => p.desculpa.definirLimite(quem.presidente, novoLimite()),
          () => p.desculpa.pedirFoto(quem.presidente, null, x.pedidoId, { versao: 0 }), () => p.desculpa.pedirModelo(quem.presidente),
        ])
          await recusaDe(f() as Promise<any>, 'AVALIACOES_INDISPONIVEL');
      } finally {
        process.env.AVALIACOES_COM_RESPOSTA = '1';
      }
      expect([p.zap.mandadas, p.zap.pagas, p.zap.pedidosDeModelo, await livro(), await banco.q(`select 1 from avaliacao_problema where tenant_id = $1`, [T])]).toEqual([[], [], [], [], []]);
    });
    const novoLimite = () => ({ ...LIMITE, versao: 0, pin: PIN });
  });
}
