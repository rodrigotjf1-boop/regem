import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import type { AuthUser } from '../../auth/auth-user';
import { HOJE, LojaDeTeste, PIN, PIN_ERRADO, abrirALoja, celular, codigo, insere, novo } from './a-loja-de-teste.teste-spec';
import * as f from './dados.frases';
import { CONTAGEM_VAZIA } from './o-que-tem';
import { conferirPeloCodigo } from './os-seis-pedidos.teste-spec';
import type { PedidoNovo } from './pedidos.service';
import { olhoNoBanco } from './semear-a-pessoa.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// APAGAR PELA TELA, com o banco: a porta do presidente sobre o motor que o `apagar-pelo-mapa` já prova tabela por tabela. Aqui: quem pode, o que
// recusa sem mexer em nada, o toque repetido e o cruzado, a resposta à pessoa e a prova que fica.

export function provaDoApagarPelaTela(url: () => string): void {
  describe('apagar os dados pela tela', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());
    beforeEach(() => l.ligarWhatsapp('cloud'));
    afterEach(() => l.limpar());

    /** Quem tem cadastro pede para apagar, e alguém confere quem é. A conversa dela com a loja está aberta, salvo quando se diz que não. */
    const pronto = async (o: { cashback?: number; prova?: 'codigo' | 'documento' | null; conversa?: boolean; pedido?: Partial<PedidoNovo> } = {}) => {
      const telefone = celular();
      const clienteId = await l.cliente('Bruna Teles', telefone);
      if (o.cashback) await insere(l.pool, 'cashback_saldo', { tenant_id: l.T, telefone, cliente_id: clienteId, tipo: 'valor', saldo: o.cashback });
      if (o.conversa !== false) await l.escreveu(telefone);
      const { id, numero, versao } = await l.pedidos.criar(l.paulo, l.CENTRO, novo({ telefone, ...o.pedido }), HOJE);
      if (o.prova === 'documento') await l.pedidos.documento(l.marina, l.CENTRO, id, { versao, ehEla: true, dia: '2027-05-19' }, HOJE);
      else if (o.prova !== null) await conferirPeloCodigo(l, id, HOJE);
      l.mandadas.length = 0;
      return { id, numero, telefone, clienteId };
    };
    const aGaveta = (id: string) => l.leitura.abrir(l.paulo, null, id, HOJE);
    /** O que a tela manda: a contagem e a versão que estão na gaveta, a frase e o PIN. */
    const corpo = async (id: string, mais: Record<string, unknown> = {}): Promise<any> => {
      const g = await aGaveta(id);
      return { visto: g.contagem ?? CONTAGEM_VAZIA, versao: g.versao, escrito: `apagar ${g.numero}`, pin: PIN, ...mais };
    };
    const apagar = (id: string, d: any, u: AuthUser = l.paulo, unidade: string | null = null) => l.apagar.apagar(u, unidade, id, d, HOJE);
    const existe = async (clienteId: string) => (await l.q(`select 1 from cliente where id = $1`, [clienteId])).length === 1;
    const LINHA = (id: string): [string, unknown[]] => ['select 1 from dados_pedido where id = $1 for update', [id]];
    /** Nada saiu, ninguém recebeu nada, e o pedido está como estava. */
    const intacta = async (p: { id: string; clienteId: string }, versao: number) => {
      expect(await existe(p.clienteId)).toBe(true);
      expect(await l.pedido(p.id)).toMatchObject({ versao, desfecho: null, nome: 'Bruna Teles', cliente_id: p.clienteId });
      expect(l.mandadas).toEqual([]);
    };

    it('tudo sai de uma vez; a pessoa recebe a resposta no WhatsApp, sem que ela entre na caixa de conversas; e a prova fica sem o nome', async () => {
      const p = await pronto({ cashback: 8.4 });
      const antes = await aGaveta(p.id);
      expect(antes.acoes).toContain('apagar');
      expect(antes.textos.depois).toBe('A pessoa recebe a resposta no WhatsApp.');
      const contagem = { ...CONTAGEM_VAZIA, cadastros: 1, conversas: 1, cashback: 840 };
      expect(antes.contagem).toEqual(contagem);

      const r = await apagar(p.id, await corpo(p.id));
      const texto = f.respostaDepoisDeApagar('Bruna Teles', p.numero, contagem, 'Paulo, Loja Centro');
      expect(r).toEqual({ id: p.id, numero: p.numero, versao: antes.versao + 1, resposta: { foi: true, texto, waMe: null } });
      expect(l.mandadas).toEqual([{ via: 'cloud', para: `55${p.telefone}`, texto, codigo: '' }]);

      expect(await existe(p.clienteId)).toBe(false);
      expect(await l.q(`select 1 from whatsapp_mensagem where tenant_id = $1 and telefone like $2`, [l.T, `%${p.telefone}`])).toEqual([]);
      expect(await l.q(`select 1 from cashback_saldo where tenant_id = $1 and telefone = $2`, [l.T, p.telefone])).toEqual([]);
      expect(await l.pedido(p.id)).toMatchObject({
        nome: null, cliente_id: null, desfecho: 'apagado', feito_por: l.paulo.colaboradorId, feito_por_nome: 'Paulo Reis', resultado: { contagem }, versao: antes.versao + 1,
      });
      const depois = await aGaveta(p.id);
      expect(depois).toMatchObject({ situacao: 'feito', titulo: `Cliente nº ${p.numero}`, acoes: ['prova'], contagem: null, textos: { resposta: null, cashback: null, depois: null } });
      expect(depois.tem.itens.map((i) => [i.titulo, i.destino])).toEqual([['Cadastro', 'Saiu'], ['Conversas', 'Saiu'], ['Cashback', 'Saiu junto']]);
      expect(depois.aconteceu.slice(-2).map((e) => e.texto)).toEqual(['Você: os dados saíram', 'A resposta foi, pelo WhatsApp da loja']);
    });

    it('quem disse que passou mal: a gaveta avisa antes, sem impedir; outro tipo de caso, o de outra pessoa e o de mais de 5 anos não avisam', async () => {
      const p = await pronto();
      const SINAL = JSON.stringify([{ codigo: 'passou_mal', nivel: 1, texto: 'passou mal', em: '2027-05-10T02:30:00Z' }]);
      const caso = (telefone: string, criado_em: string, sinais: string | null = SINAL) =>
        insere(l.pool, 'atendimento_chamado', { tenant_id: l.T, unidade_id: l.CENTRO, tipo: 'reclamacao', status: 'resolvido', telefone, mensagem: 'passei mal com o lanche', sinais, criado_em });
      await caso(p.telefone, '2027-05-12T15:00:00Z', null);
      await caso(celular(), '2027-05-12T15:00:00Z');
      await caso(p.telefone, '2020-05-12T15:00:00Z');
      const sem = await aGaveta(p.id);
      expect(sem.tem).toMatchObject({ aviso: null, atencao: null });

      // 02:30 em UTC ainda é a noite de 09/05 na loja.
      await caso(p.telefone, '2027-05-10T02:30:00Z');
      const com = await aGaveta(p.id);
      expect(com.tem.aviso).toBeNull();
      expect(com.tem.atencao).toBe(f.antesDeApagarASaude(1, '2027-05-09', '2027-05-19'));
      expect(com.tem.atencao).toMatch(/^Em 09\/05, esta pessoa disse que passou mal\. .*fale com o advogado antes\.$/);
      expect(com.acoes).toContain('apagar');

      // Quem decide é o presidente: com o aviso na tela, o apagar segue o mesmo.
      await apagar(p.id, await corpo(p.id));
      expect((await aGaveta(p.id)).tem.atencao).toBeNull();
      expect(await l.q(`select count(*)::int as n from atendimento_chamado where tenant_id = $1 and telefone = $2`, [l.T, p.telefone])).toEqual([{ n: 0 }]);
    });

    it('nem a trilha, nem "o que aconteceu", nem o pedido guardam o nome, o telefone ou a resposta', async () => {
      const p = await pronto({ cashback: 3 });
      await apagar(p.id, await corpo(p.id));
      const trilha = await l.trilha(p.id);
      expect(trilha[trilha.length - 1]).toMatchObject({
        acao: 'dados.apagou', tipo: 'lgpd', actor_id: l.paulo.colaboradorId, actor_perfil: 'presidente', unidade_id: l.CENTRO,
        detalhe: { numero: p.numero, como: 'apagado', contagem: { ...CONTAGEM_VAZIA, cadastros: 1, conversas: 1, cashback: 300 } },
      });
      const tudo = JSON.stringify([trilha, await l.eventos(p.id), await l.pedido(p.id)]);
      expect(tudo).not.toMatch(/Bruna|Teles/);
      expect(tudo).not.toContain(p.telefone.slice(-8));
      expect(tudo).not.toContain('Os seus dados saíram');
    });

    it('o mesmo toque de novo devolve o que já foi feito, sem PIN e sem mandar outra mensagem; o de outra pessoa, não', async () => {
      const p = await pronto();
      const d = await corpo(p.id);
      const primeira = await apagar(p.id, d);
      const segunda = await apagar(p.id, { ...d, pin: PIN_ERRADO });
      expect(segunda).toEqual({ ...primeira, resposta: { foi: true, texto: primeira.resposta.texto.replace('Oi, Bruna.', 'Oi.'), waMe: null } });
      expect(l.mandadas).toHaveLength(1);
      await expect(apagar(p.id, d, l.sonia)).rejects.toMatchObject(codigo('MUDOU', { versao: primeira.versao }));
      await expect(apagar(p.id, { ...d, versao: primeira.versao })).rejects.toMatchObject(codigo('JA_FEITO'));
    });

    it('dois ao mesmo tempo valem um: uma limpeza, uma resposta e uma prova', async () => {
      const p = await pronto();
      const d = await corpo(p.id);
      const r = await l.juntas(LINHA(p.id), () => apagar(p.id, d), () => apagar(p.id, d));
      expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(l.mandadas).toHaveLength(1);
      expect((await l.eventos(p.id)).filter((e) => e.tipo === 'fechou')).toHaveLength(1);
      expect((await l.pedido(p.id)).versao).toBe(d.versao + 1);
      expect(await existe(p.clienteId)).toBe(false);
    });

    it('quem não pode, a frase errada, o PIN errado, a contagem velha e quem falta conferir: nada muda', async () => {
      const p = await pronto({ cashback: 5 });
      const d = await corpo(p.id);
      const recusa = async (tentativa: Promise<unknown>, code: string, details?: Record<string, unknown>) => {
        await expect(tentativa).rejects.toMatchObject(codigo(code, details));
        await intacta(p, d.versao);
      };
      await recusa(apagar(p.id, d, l.marina, l.CENTRO), 'SO_PRESIDENTE');
      await recusa(apagar(p.id, d, l.suporte), 'SO_PRESIDENTE');
      await recusa(apagar(p.id, d, l.vizinho), 'PEDIDO_NAO_ENCONTRADO');
      await recusa(apagar(p.id, d, l.paulo, l.NORTE), 'PEDIDO_NAO_ENCONTRADO');
      await recusa(apagar('nao-e-um-id', d), 'PEDIDO_NAO_ENCONTRADO');
      await recusa(apagar(p.id, { ...d, versao: d.versao - 1 }), 'MUDOU', { versao: d.versao });
      await recusa(apagar(p.id, { ...d, escrito: `apagar ${p.numero + 1}` }), 'FALTA_A_FRASE');
      await recusa(apagar(p.id, { ...d, escrito: 'sim' }), 'FALTA_A_FRASE');
      await recusa(apagar(p.id, { ...d, visto: { ...d.visto, cashback: 0 } }), 'CONTAGEM_MUDOU');
      await recusa(apagar(p.id, d, l.sonia), 'SEM_PIN');
      await recusa(apagar(p.id, { ...d, pin: PIN_ERRADO }), 'PIN_ERRADO');
      // Com maiúscula e espaço sobrando, a frase é a mesma.
      expect((await apagar(p.id, { ...d, escrito: `  Apagar   ${p.numero} ` })).resposta.foi).toBe(true);

      const semProva = await pronto({ prova: null });
      const g = await aGaveta(semProva.id);
      expect(g.acoes).not.toContain('apagar');
      await expect(apagar(semProva.id, { visto: g.contagem, versao: g.versao, escrito: `apagar ${g.numero}`, pin: PIN })).rejects.toMatchObject(codigo('FALTA_CONFERIR'));
      await intacta(semProva, g.versao);
    });

    it('um pedido em andamento segura: a gaveta diz antes, o servidor recusa, e nada muda em tabela nenhuma', async () => {
      const p = await pronto();
      const aberto = await insere(l.pool, 'pedido_externo', { tenant_id: l.T, unidade_id: l.CENTRO, canal: 'cardapio', status: 'novo', numero: 84, cliente_id: p.clienteId, cliente_nome: 'Bruna Teles', cliente_telefone: p.telefone });
      const d = await corpo(p.id);
      expect((await aGaveta(p.id)).tem.aviso).toBe('O pedido nº 84 está em andamento. Os dados só saem depois da entrega.');
      const olho = await olhoNoBanco(url());
      try {
        const antes = await olho.foto();
        await expect(apagar(p.id, d)).rejects.toMatchObject({ response: { code: 'PEDIDO_EM_ANDAMENTO', message: 'O pedido nº 84 está em andamento. Os dados só saem depois da entrega.' } });
        expect(await olho.foto()).toEqual(antes);
      } finally {
        await olho.fechar();
      }
      // Entregue, o mesmo diálogo serve: a contagem já levava o pedido.
      await l.q(`update pedido_externo set status = 'concluido', concluido_em = now() where id = $1`, [aberto.id]);
      expect((await apagar(p.id, d)).resposta.foi).toBe(true);
      expect((await l.q(`select cliente_nome, cliente_telefone, cliente_id from pedido_externo where id = $1`, [aberto.id]))[0]).toEqual({ cliente_nome: null, cliente_telefone: null, cliente_id: null });
    });

    it('o pedido que entra depois do PIN, antes da limpeza: a conferência de dentro da transação o vê, e nada sai', async () => {
      const p = await pronto();
      const d = await corpo(p.id);
      const [r] = await l.juntas(
        [
          `with s as materialized (select id from dados_pedido where id = $1 for update)
           insert into pedido_externo (tenant_id, unidade_id, canal, status, numero, cliente_id, cliente_nome) select $2, $3, 'cardapio', 'novo', 85, $4, 'Bruna Teles' from s`,
          [p.id, l.T, l.CENTRO, p.clienteId],
        ],
        () => apagar(p.id, d),
      );
      expect(r).toMatchObject({ status: 'rejected', reason: codigo('PEDIDO_EM_ANDAMENTO') });
      await intacta(p, d.versao);
    });

    it('conferido pelo documento, nada vai sozinho a um telefone que ninguém provou: o presidente copia a resposta', async () => {
      const p = await pronto({ prova: 'documento' });
      const g = await aGaveta(p.id);
      expect(g.textos.depois).toBe('Depois, copie a resposta e mande de onde a pessoa falou com você.');
      const r = await apagar(p.id, await corpo(p.id));
      expect(r.resposta).toEqual({ foi: false, texto: expect.stringContaining('Oi, Bruna. Os seus dados saíram'), waMe: null });
      expect(l.mandadas).toEqual([]);
      expect((await l.eventos(p.id)).map((e) => e.tipo)).not.toContain('respondeu');
    });

    it('a mensagem que não sai não desfaz o que foi feito: a resposta fica pronta para mandar pelo WhatsApp da pessoa, uma vez só', async () => {
      const semConversa = await pronto({ conversa: false });
      const r = await apagar(semConversa.id, await corpo(semConversa.id));
      expect(r.resposta.foi).toBe(false);
      expect(r.resposta.waMe).toBe(`https://wa.me/55${semConversa.telefone}?text=${encodeURIComponent(r.resposta.texto)}`);
      expect((await l.eventos(semConversa.id)).pop()).toMatchObject({ tipo: 'respondeu', detalhe: { foi: false } });

      const caiu = await pronto();
      const d = await corpo(caiu.id);
      l.envio.cloud = 'cai';
      const c = await apagar(caiu.id, d);
      expect(c.resposta).toMatchObject({ foi: false, waMe: expect.stringContaining(caiu.telefone) });
      expect(await existe(caiu.clienteId)).toBe(false);
      expect((await apagar(caiu.id, d)).resposta).toMatchObject({ foi: false, waMe: null });
    });

    it('pela conexão por QR Code não há janela de 24 horas: a resposta vai', async () => {
      const p = await pronto({ conversa: false });
      const d = await corpo(p.id);
      await l.ligarWhatsapp('evolution');
      expect((await apagar(p.id, d)).resposta.foi).toBe(true);
      expect(l.mandadas).toMatchObject([{ via: 'qr', para: `55${p.telefone}` }]);
    });

    it('a ficha de vaga: ela e a entrevista saem, e a decisão fica como prova', async () => {
      const telefone = celular();
      const ficha = await l.candidato('Talita Souza', telefone, l.NORTE);
      await insere(l.pool, 'candidato_decisao', { tenant_id: l.T, unidade_id: l.NORTE, candidato_id: ficha, decisao: 'nao_seguir', motivo: 'horario', decidido_por: l.paulo.colaboradorId, expurgo_em: '2028-12-01' });
      await l.escreveu(telefone);
      const { id } = await l.pedidos.criar(l.paulo, l.NORTE, novo({ nome: 'Talita Souza', quem: 'candidato', telefone }), HOJE);
      await conferirPeloCodigo(l, id, HOJE);
      const r = await apagar(id, await corpo(id));
      expect(r.resposta.texto).toContain('A decisão sobre a sua vaga fica por 2 anos');
      expect(await l.q(`select 1 from candidato where id = $1`, [ficha])).toEqual([]);
      expect(await l.q(`select candidato_id from candidato_decisao where tenant_id = $1`, [l.T])).toEqual([{ candidato_id: null }]);
      expect(await l.pedido(id)).toMatchObject({ desfecho: 'apagado', nome: null, candidato_id: null });
    });

    it('o pedido de gravação da mesma pessoa segue aberto, sem o nome; o código que esperava resposta não vale mais', async () => {
      const p = await pronto();
      const gravacao = await l.pedidos.criar(l.paulo, l.CENTRO, novo({ quer: 'gravacao', telefone: p.telefone, gravadoDia: '2027-05-18', gravadoOnde: 'salão', guardaDias: 30 }), HOJE);
      const copia = await l.pedidos.criar(l.paulo, l.CENTRO, novo({ quer: 'copia', telefone: p.telefone }), HOJE);
      await l.quemE.mandar(l.paulo, null, copia.id, copia.versao, HOJE);
      const doCodigo = l.mandadas[l.mandadas.length - 1].codigo;
      await apagar(p.id, await corpo(p.id));
      expect(await l.pedido(gravacao.id)).toMatchObject({ desfecho: null, nome: null, cliente_id: null });
      expect(await l.pedido(copia.id)).toMatchObject({ desfecho: 'dados_apagados', nome: null });
      await expect(l.quemE.conferir(l.paulo, null, copia.id, doCodigo, HOJE)).rejects.toMatchObject({ response: { code: expect.any(String) } });
      expect((await aGaveta(gravacao.id)).titulo).toBe(`Cliente nº ${gravacao.numero}`);
    });

    it('com a separação por empresa ligada no banco, apaga igual', async () => {
      const p = await pronto({ cashback: 2 });
      const d = await corpo(p.id);
      const r = await comEmpresaNoBanco(l.T, () => l.comBarreira.apagar.apagar(l.paulo, null, p.id, d, HOJE));
      expect(r.resposta.foi).toBe(true);
      expect(await existe(p.clienteId)).toBe(false);
      expect(await l.pedido(p.id)).toMatchObject({ desfecho: 'apagado', nome: null, resultado: { contagem: d.visto } });
    });

    describe('o aviso do cashback', () => {
      const avisar = (id: string, d: any, u: AuthUser = l.paulo) => l.apagar.avisarDoCashback(u, null, id, d, HOJE);
      const oAviso = async (id: string, mais: Record<string, unknown> = {}): Promise<any> => {
        const g = await aGaveta(id);
        return { texto: g.textos.cashback ?? 'Oi! Você tem cashback na loja.', escrito: `enviar ${g.numero}`, versao: g.versao, ...mais };
      };

      it('vai ao telefone provado, com o texto que o presidente deixou, e fica na conversa; o prazo e o pedido seguem', async () => {
        const p = await pronto({ cashback: 8.4 });
        const g = await aGaveta(p.id);
        expect(g.acoes).toEqual(expect.arrayContaining(['apagar', 'cashback']));
        expect(g.textos.cashback).toContain('R$ 8,40 de cashback');
        const texto = `${g.textos.cashback}\n\nEspero até sexta.`;
        const d = await oAviso(p.id, { texto });
        const r = await avisar(p.id, d);
        expect(r).toEqual({ id: p.id, numero: p.numero, versao: g.versao + 1, mensagem: { foi: true, texto, waMe: null } });
        expect(l.mandadas).toEqual([{ via: 'cloud', para: `55${p.telefone}`, texto, codigo: '', naConversa: true }]);
        expect(await avisar(p.id, d)).toEqual(r);
        expect(l.mandadas).toHaveLength(1);
        const depois = await aGaveta(p.id);
        expect(depois).toMatchObject({ situacao: g.situacao, versao: g.versao + 1 });
        expect(depois.aconteceu.pop()?.texto).toBe('Você avisou do cashback');
        const trilha = await l.trilha(p.id);
        expect(trilha[trilha.length - 1]).toMatchObject({ acao: 'dados.cashback', detalhe: { numero: p.numero, foi: true, letras: texto.length } });
        expect(JSON.stringify([trilha, await l.eventos(p.id)])).not.toMatch(/Bruna|sexta/);
        // Depois do aviso, o apagar segue como estava.
        expect((await apagar(p.id, await corpo(p.id))).resposta.foi).toBe(true);
      });

      it('dois toques juntos mandam um aviso só', async () => {
        const p = await pronto({ cashback: 4 });
        const d = await oAviso(p.id);
        const r = await l.juntas(LINHA(p.id), () => avisar(p.id, d), () => avisar(p.id, d));
        expect(l.mandadas).toHaveLength(1);
        expect(r.filter((x) => x.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
        for (const x of r) if (x.status === 'rejected') expect(x.reason).toMatchObject(codigo('MUDOU', { versao: d.versao + 1 }));
      });

      it('sem cashback, sem a frase, sem o telefone provado ou para quem não é o presidente: não vai', async () => {
        const sem = await pronto();
        await expect(avisar(sem.id, await oAviso(sem.id))).rejects.toMatchObject(codigo('NAO_CABE'));
        const p = await pronto({ cashback: 4 });
        const d = await oAviso(p.id);
        await expect(avisar(p.id, { ...d, escrito: `enviar ${p.numero + 1}` })).rejects.toMatchObject(codigo('FALTA_A_FRASE'));
        await expect(avisar(p.id, { ...d, texto: ' curto     ' })).rejects.toMatchObject(codigo('CORPO_INVALIDO'));
        await expect(avisar(p.id, d, l.marina)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
        await expect(avisar(p.id, d, l.vizinho)).rejects.toMatchObject(codigo('PEDIDO_NAO_ENCONTRADO'));
        expect((await l.pedido(p.id)).versao).toBe(d.versao);

        // Pelo documento, o telefone do cadastro pode ser de outra pessoa hoje: o texto fica para copiar.
        const doc = await pronto({ cashback: 4, prova: 'documento' });
        const g = await aGaveta(doc.id);
        expect(g.acoes).toEqual(expect.arrayContaining(['apagar', 'responder']));
        expect(g.acoes).not.toContain('cashback');
        expect(g.textos).toMatchObject({ cashback: null, resposta: expect.stringContaining('R$ 4,00 de cashback') });
        await expect(avisar(doc.id, await oAviso(doc.id))).rejects.toMatchObject(codigo('NAO_CABE'));
        expect(l.mandadas).toEqual([]);
      });

      it('o que não sai volta pronto para o presidente mandar', async () => {
        const p = await pronto({ cashback: 4, conversa: false });
        const r = await avisar(p.id, await oAviso(p.id));
        expect(r.mensagem).toMatchObject({ foi: false, waMe: expect.stringContaining(`wa.me/55${p.telefone}`) });
        expect((await aGaveta(p.id)).aconteceu.pop()?.texto).toBe('O aviso do cashback não saiu pelo WhatsApp da loja');
      });
    });
  });
}
