import { AGORA, HOJE, MES, recusaDe, type BancoDasCampanhas, type Zap } from './banco-das-campanhas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TETO NAS CAMPANHAS E NAS AUTOMÁTICAS que já existem, pelos serviços de verdade: sem o teto escolhido nada muda, e com ele a campanha guarda o
// lugar ao nascer, pede licença a cada mensagem e devolve o que não saiu.

const UMA = 3217;
const MENSAGEM = 'Hoje tem batata em dobro em todo lanche.';
const COM_MODELO = { mensagem: MENSAGEM, segmento: 'todos', instanciaTipo: 'marketing', templateNome: 'oferta', templateVars: { 1: 'nome' } };

export function provaDosEncaixes(banco: BancoDasCampanhas): void {
  const { T, T2 } = banco;
  const criar = (z: Zap, o: Record<string, unknown> = {}, opcoes: Record<string, unknown> = {}) => z.campanhas.criar(T, null, null, { ...COM_MODELO, ...o } as any, opcoes);
  const clientes = async (n: number, t = T) => {
    const todos: { id: string; telefone: string }[] = [];
    for (let i = 0; i < n; i++) todos.push(await banco.clienteDe(`Cliente ${i + 1}`, banco.telefone(), t));
    return todos;
  };
  const quantas = async (tabela: string) => (await banco.q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [T]))[0].n as number;

  describe('sem o teto, a campanha e a automática são as de sempre', () => {
    it.each([['a chave desligada', '0', true], ['a chave ligada e ninguém escolheu', '1', false]])('%s: cria, manda e nada entra no livro', async (_n, chave, escolhido) => {
      if (escolhido) await banco.comTeto(1000);
      process.env.CAMPANHAS_COM_TETO = chave as string;
      try {
        const z = banco.zap();
        await clientes(40);
        // Com o teto de R$ 10,00 valendo, as 40 não caberiam; e o texto que a lei segura passaria pela mesma porta de hoje.
        const c = await criar(z, { mensagem: 'Peça hoje e concorra a um ano de lanche grátis!' });
        expect(c.total).toBe(40);
        await z.volta(3);
        expect(z.saidas).toHaveLength(3);
        expect([await quantas('campanha_gasto'), await quantas('campanha_teto_reserva'), await quantas('campanha_proposta')]).toEqual([0, 0, 0]);
      } finally {
        process.env.CAMPANHAS_COM_TETO = '1';
      }
    });
  });

  describe('a campanha escrita à mão', () => {
    it('guarda no teto o que vai gastar, gasta ao mandar e solta o resto ao acabar', async () => {
      await banco.comTeto(30000);
      const [a, b] = await clientes(2);
      const z = banco.zap();
      const c = await criar(z);
      expect(await banco.mes()).toMatchObject({ usado: 0, marcado: 2 * UMA });
      await z.volta();
      expect(await banco.mes()).toMatchObject({ usado: UMA, marcado: UMA });
      // Um deles pede SAIR antes da vez: não recebe, e o lugar dele volta quando a campanha acaba.
      const falta = (await banco.situacoes(c.id)).find((s) => s.status === 'pendente')!;
      await banco.novo('marketing_optout', { tenant_id: T, telefone: falta.telefone });
      await z.volta(2);
      expect(z.saidas).toHaveLength(1);
      expect((await banco.situacoes(c.id)).map((s) => s.status).sort()).toEqual(['enviado', 'excluido']);
      expect(await banco.mes()).toMatchObject({ usado: UMA, marcado: 0 });
      expect([a, b].map((x) => x.telefone)).toContain(falta.telefone);
    });

    it('não cabendo, nada é criado: o presidente lê quanto falta, e o gerente, só que não cabe', async () => {
      await banco.comTeto(1000);
      await clientes(32);
      const z = banco.zap();
      const doPresidente = await recusaDe(criar(z, {}, { verOTeto: true }), 'TETO_DO_MES');
      expect(doPresidente.details).toEqual({ custo: 1029, cabe: 1000 });
      const doGerente = await recusaDe(criar(z), 'TETO_DO_MES');
      expect(doGerente.details).toBeUndefined();
      expect(JSON.stringify(doGerente)).not.toMatch(/R\$|\d{2,}/);
      expect([await quantas('campanha'), await quantas('campanha_envio'), (await banco.mes())!.marcado]).toEqual([0, 0, 0]);
    });

    it('a campanha marcada para o mês que vem entra no teto de lá', async () => {
      await banco.comTeto(30000);
      await clientes(3);
      await criar(banco.zap(), { agendada: true, iniciaEm: '2027-05-03T14:00:00Z' });
      expect([(await banco.mes())!.marcado, (await banco.mes('2027-05-01'))!.marcado]).toEqual([0, 3 * UMA]);
    });

    it('o que a Meta recusou volta ao teto; o que caiu sem resposta fica contado, porque pode ter saído', async () => {
      await banco.comTeto(30000);
      await clientes(2);
      const erros = [new Error('WhatsApp oficial: falha ao enviar modelo (400)'), new Error('WhatsApp oficial: falha ao enviar modelo (sem resposta)')];
      const z = banco.zap({ falha: () => erros.shift() ?? null });
      const c = await criar(z);
      await z.volta();
      expect(await banco.mes()).toMatchObject({ usado: 0, marcado: UMA });
      await z.volta();
      expect(await banco.mes()).toMatchObject({ usado: UMA, marcado: 0 });
      expect((await banco.situacoes(c.id)).map((s) => s.status)).toEqual(['falha', 'falha']);
    });

    it('a excluída no meio solta o que faltava, e o que já saiu continua contado', async () => {
      await banco.comTeto(30000);
      await clientes(4);
      const z = banco.zap();
      const c = await criar(z);
      await z.volta();
      await z.campanhas.excluir(T, c.id);
      expect(await banco.mes()).toMatchObject({ usado: UMA, marcado: 0 });
    });

    it('sem lugar no teto, ela para e espera, sem perder a vez; aumentou, ela continua', async () => {
      await banco.comTeto(30000);
      await clientes(2);
      const z = banco.zap();
      const c = await criar(z);
      // O presidente baixou o teto para menos do que ela custa.
      await banco.q(`update campanha_teto_mes set teto_dm = 0 where tenant_id = $1`, [T]);
      await z.volta(2);
      expect(z.saidas).toHaveLength(0);
      expect((await banco.situacoes(c.id)).map((s) => s.status)).toEqual(['pendente', 'pendente']);
      await banco.comTeto(30000);
      await z.volta(2);
      expect(z.saidas).toHaveLength(2);
    });

    it('quem já recebeu 2 ofertas no mês fica fora, e a campanha segue com os outros', async () => {
      await banco.comTeto(30000);
      const [a] = await clientes(2);
      for (let i = 0; i < 2; i++) await banco.teto().gastar(banco.mensagem({ telefone: a.telefone }), AGORA);
      const z = banco.zap();
      const c = await criar(z);
      await z.volta(3);
      expect(z.saidas).toHaveLength(1);
      expect((await banco.situacoes(c.id)).find((s) => s.telefone === a.telefone)).toMatchObject({ status: 'excluido', erro: 'já recebeu 2 ofertas neste mês' });
    });

    it('pelo QR Code a mensagem não é cobrada: conta na pessoa e não gasta o teto', async () => {
      await banco.comTeto(1000);
      await clientes(40);
      const z = banco.zap({ provedor: 'evolution' });
      await criar(z, { templateNome: null, templateVars: null });
      await z.volta(2);
      expect(z.saidas).toHaveLength(2);
      expect(await banco.mes()).toMatchObject({ usado: 0, marcado: 0 });
      expect(await quantas('campanha_gasto')).toBe(2);
    });
  });

  describe('o que a lei não deixa', () => {
    it('a campanha não nasce, ninguém recebe, e o texto fica segurado com o motivo e a norma', async () => {
      await banco.comTeto(30000);
      await clientes(3);
      const { gerente } = await banco.quemMexe();
      const z = banco.zap();
      const tentar = () => recusaDe(z.campanhas.criar(T, gerente.colaboradorId!, gerente.unidadeId!, { ...COM_MODELO, mensagem: 'Peça hoje e concorra a um ano de lanche grátis!' } as any), 'CAMPANHA_SEGURADA');
      const r = await tentar();
      expect(r.details).toMatchObject({ trecho: 'concorra', lei: { nome: 'Lei 5.768/1971, art. 1º' } });
      const [p] = await banco.q(`select id::text as id, situacao, motivo, numero, lei ->> 'regra' as regra, criada_por_nome, unidade_id::text as loja, so_maiores from campanha_proposta where tenant_id = $1`, [T]);
      expect(p).toEqual({ id: r.details.id, situacao: 'segurada', motivo: 'escrita', numero: 1, regra: 'sorteio', criada_por_nome: 'Gil Gerente', loja: banco.centro.id, so_maiores: false });
      // De novo, o mesmo texto é a mesma linha.
      expect((await tentar()).details.id).toBe(p.id);
      expect([await quantas('campanha'), await quantas('campanha_proposta')]).toEqual([0, 1]);
    });

    it.each([
      ['a mensagem B', { mensagemB: 'Entrega em 30 minutos ou é grátis.' }, 'pressa'],
      ['a bebida, mesmo com "só para maiores" escrito: o segmento não sabe a idade', { mensagem: 'Chope em dobro na sexta. Só para maiores de 18 anos.' }, 'bebida'],
    ])('também segura %s', async (_n, o, regra) => {
      await banco.comTeto(30000);
      await clientes(1);
      await recusaDe(criar(banco.zap(), o), 'CAMPANHA_SEGURADA');
      expect(await banco.q(`select lei ->> 'regra' as regra from campanha_proposta where tenant_id = $1`, [T])).toEqual([{ regra }]);
    });

    it('e o texto do modelo do WhatsApp, que é o que o cliente lê', async () => {
      await banco.comTeto(30000);
      await clientes(1);
      await banco.novo('whatsapp_template', { tenant_id: T, nome: 'oferta', idioma: 'pt_BR', categoria: 'MARKETING', status: 'aprovado', corpo: 'Oi, {{1}}! Avalie com 5 estrelas e ganhe uma batata.' });
      await recusaDe(criar(banco.zap()), 'CAMPANHA_SEGURADA');
      expect(await quantas('campanha')).toBe(0);
    });
  });

  describe('as automáticas', () => {
    const parabens = async (n: number, t = T) => {
      await banco.novo('relacionamento_config', { tenant_id: t, aniversario_ativo: true, aniversario_presente: 'nada', intervalo_ofertas_dias: 7 }).catch(() => undefined);
      for (let i = 0; i < n; i++) {
        const c = await banco.clienteDe(`Aniversariante ${i}`, banco.telefone(), t);
        await banco.novo('cliente_aniversario', { cliente_id: c.id, tenant_id: t, dia: 12, mes: 4, informado_em: '2026-06-01T12:00:00Z' });
        await banco.automatica('aniversario', c.telefone, { t, cliente_id: c.id, referencia: '2027' });
      }
    };
    const mandar = async (z: Zap, t = T) => z.automaticas.mandar(t, HOJE, await z.automaticas.ajustes(t), { pronto: true, provedor: 'cloud', phoneId: '1', oferta: true } as any, 'aniversario');
    const doDia = (t = T) => banco.q(`select status, motivo from relacionamento_envio where tenant_id = $1 order by status, motivo`, [t]);

    it('gastam do mesmo teto: chegou, a próxima não sai e diz por quê', async () => {
      await banco.comTeto(1000);
      for (let i = 0; i < 30; i++) await banco.teto().gastar(banco.mensagem(), AGORA);
      await parabens(2);
      const z = banco.zap();
      expect(await mandar(z)).toBe(1);
      expect(z.saidas).toHaveLength(1);
      expect(await doDia()).toEqual([{ status: 'enviado', motivo: null }, { status: 'fora', motivo: 'o teto do mês das campanhas chegou' }]);
      expect(await banco.mes()).toMatchObject({ usado: 31 * UMA, chegou: true });
    });

    it('a que a Meta recusou volta ao teto; a de outra empresa não gasta o daqui', async () => {
      await banco.comTeto(30000);
      await parabens(1);
      await parabens(1, T2);
      expect(await mandar(banco.zap({ falha: () => new Error('falha ao enviar modelo (400)') }))).toBe(0);
      expect((await banco.mes())!.usado).toBe(0);
      expect(await mandar(banco.zap(), T2)).toBe(1);
      expect([(await banco.mes())!.usado, await banco.mes(MES, T2)]).toEqual([0, null]);
    });

    it('sem o teto, saem todas, como hoje', async () => {
      await parabens(3);
      expect(await mandar(banco.zap())).toBe(3);
      expect(await quantas('campanha_gasto')).toBe(0);
    });

    it('a campanha e o aniversário disputam os últimos reais ao mesmo tempo: uma sai e a outra para', async () => {
      await banco.comTeto(30000);
      const [c] = await clientes(1);
      const z = banco.zap();
      await criar(z);
      await parabens(1);
      // O teto baixou até caber uma só, e a campanha perdeu o lugar guardado.
      await banco.q(`delete from campanha_teto_reserva where tenant_id = $1`, [T]);
      await banco.q(`update campanha_teto_mes set teto_dm = $2, marcado_dm = 0 where tenant_id = $1`, [T, UMA + 100]);
      await banco.q(`update campanha set intervalo_seg = -100000000 where tenant_id = $1`, [T]);
      await banco.cruzando(`select 1 from campanha_teto_mes where tenant_id = $1 and mes = $2 for update`, [T, MES], [() => z.campanhas.worker(), () => mandar(z).then(() => undefined)]);
      expect(z.saidas).toHaveLength(1);
      expect((await banco.mes())!.usado).toBe(UMA);
      expect(c.telefone).toBeTruthy();
    });
  });
}
