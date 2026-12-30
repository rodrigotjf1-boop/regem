import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { MOTIVO_FORA_DE_VENDA } from '../../common/fora-de-venda';
import { cenarioDoCaso } from '../seguranca-alimentos/caso-do-desenho.teste-spec';
import type { CenarioDaCozinha } from '../seguranca-alimentos/equipe-da-cozinha.teste-spec';
import { linha } from '../seguranca-alimentos/lista-da-anvisa.teste-spec';
import { conferenciaPedida, PRAZO_MUDADO, TEXTOS_DA_COZINHA_NO_MISTER as T } from './mister-acoes-cozinha';
import { saiuDosAvisosDaCozinha } from './mister-avisos-cozinha';
import type { MisterAvisosService } from './mister-avisos.service';
import { NA_MEMORIA_DO_CASO, NAO_E_MAIS_SEU, PRATOS_JA_FORA, QUEM_CONFERIA_SAIU } from './mister-cozinha-avisos-respostas';
import { botao, HOJE, textos, titulos, type BancoDaConversa, type Conversa, type Dita } from './mister-cozinha-banco.teste-spec';
import { PREFIXO_DA_COZINHA } from './mister-cozinha-toques';
import { MisterGuardadosService } from './mister-guardados.service';
import type { MisterParaVoceService } from './mister-para-voce.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { TEXTOS_DA_SESSAO } from './mister-procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS BOTÕES DOS AVISOS DA COZINHA (fase S5), contra o Postgres de verdade: do aviso que chegou ao que ficou gravado. Quem monta a loja, faz a
// volta dos avisos e chama esta prova é a `mister-cozinha-avisos-pg.spec.ts`; os textos, um a um, estão em
// `mister-cozinha-avisos-respostas.spec.ts`. Tudo inventado.

const PIN = '482913';
const CURSO = 'https://curso.exemplo.com.br/alimentos';
const APP = 'https://app.dmsregem.com';
const NAO_TRATEI = 'Não consegui tratar o toque agora. Tente de novo em instantes.';

export interface MundoDosToques {
  banco: BancoDaConversa;
  c: Conversa;
  quem: CenarioDaCozinha;
  avisos: MisterAvisosService;
  paraVoce: MisterParaVoceService;
  /** Uma volta dos avisos naquele instante, com todos dentro das 24 horas do WhatsApp: o que saiu nela. */
  rodar: (agora: Date) => Promise<Dita[]>;
  avisosDe: () => Promise<any[]>;
  perfil: (u: AuthUser, areas: Record<string, unknown>) => Promise<void>;
  noEstado: (uf: string) => Promise<unknown>;
  as: (hora: string, dia?: string) => Date;
}

export function provaDosToques(mundo: () => MundoDosToques): void {
  describe('os botões dos avisos', () => {
    let m: MundoDosToques;
    let gil: AuthUser;
    let nara: AuthUser;
    let paula: AuthUser;
    beforeEach(() => {
      m = mundo();
      [gil, nara, paula] = [m.quem.gerente, m.quem.gerenteDoNorte, m.quem.presidente];
    });

    // ── quem toca ──
    /** A mensagem desta pessoa nesta volta, e só uma. */
    const para = (u: AuthUser, l: readonly Dita[]): Dita => {
      const dela = l.filter((d) => d.para === m.c.telefoneDe(u));
      expect([u.nome, dela.length]).toEqual([u.nome, 1]);
      return dela[0];
    };
    const toca = (u: AuthUser, d: Dita, titulo: string): Promise<Dita[]> => m.c.toca(u, botao(d, titulo));
    const ouviu = async (u: AuthUser, d: Dita, titulo: string): Promise<string[]> => textos(await toca(u, d, titulo));
    /** Em Mister › Para você a pessoa já está dentro do Regem: não há mensagem do WhatsApp por trás do toque. */
    const pelaTela = (u: AuthUser, id: string): Promise<Dita[]> =>
      m.c.dizendo(async () => {
        const vinculo = { tenantId: u.tenantId, colaboradorId: u.colaboradorId, unidadeId: u.unidadeId ?? null, nivel: u.categoria as any, empresa: 'Exemplo' };
        expect(await m.c.donos.get(PREFIXO_DA_COZINHA)!(id, { telefone: m.c.telefoneDe(u), vinculos: [vinculo], wamid: null })).toBe(true);
      });
    const feito = (l: readonly Dita[]): string => l.at(-1)?.texto ?? '';
    /** O PIN da sessão pedido a cada 12 horas, e ninguém o disse ainda. */
    const comPinNaSessao = async (u: AuthUser): Promise<void> => {
      await m.banco.comPin(u, PIN);
      await m.banco.novo('mister_conversa_config', { tenant_id: u.tenantId, pin_a_cada_h: 12 });
    };

    // ── a loja ──
    const comPimenta = async (pimenta: string, nome: string): Promise<string> => {
      const ficha = await m.banco.novo('ficha_tecnica', { tenant_id: m.banco.T, nome });
      await m.banco.novo('ficha_ingrediente', { tenant_id: m.banco.T, ficha_id: ficha, insumo_nome: 'Pimenta', quantidade: 1, item_id: pimenta });
      return m.banco.produto(nome, { ficha });
    };
    /** A Anvisa mandou recolher a pimenta da Loja Centro: às 10:45 o aviso chega ao Gil e à Paula. */
    const recolheram = async (): Promise<Dita[]> => {
      const { pimenta } = await m.banco.estoqueDoDesenho();
      for (const nome of ['X-bacon especial', 'Batata com queijo']) await comPimenta(pimenta, nome);
      await m.c.chegaALista(linha({ dia: '12/21/2026 00:00:00' }));
      return m.rodar(m.as('10:45'));
    };
    const tarefas = (): Promise<any[]> =>
      m.banco.q(
        `select btrim(c.nome) as quem, d.titulo, i.data::text as data, i.unidade_id::text as loja from tarefa_instancia i join tarefa_def d on d.id = i.tarefa_def_id
           left join colaborador c on c.id = i.colaborador_resolvido_id where i.tenant_id = $1 order by i.id`,
        [m.banco.T],
      );
    /** O cliente escreveu às 10:12 sobre um pedido da véspera, com Ana na cozinha: às 10:14 o aviso chega ao Gil e à Paula. */
    const passouMal = async (outros: string[] = []): Promise<{ caso: string; ditas: Dita[] }> => {
      const cenario = cenarioDoCaso(m.banco);
      const { bacon, batata } = await cenario.preparar();
      const itens: [string, string, number][] = [[bacon, 'X-bacon especial', 1], [batata, 'Batata com queijo', 1]];
      for (const nome of outros) itens.push([await m.banco.produto(nome), nome, 1]);
      const pedido = await cenario.pedido({ em: '2026-12-21T23:14:00Z', itens });
      await cenario.naEscala('Ana Cozinha', 'Chapeiro', { mexe: true, dia: '2026-12-21' });
      const caso = await cenario.caso({ em: '2026-12-22T13:12:00Z', pedidoId: pedido.id, cliente: 'Cliente Inventado' });
      return { caso, ditas: await m.rodar(m.as('10:14')) };
    };
    const travas = async (): Promise<string[]> =>
      (await m.banco.q(`select p.nome from produto_pausa_estoque x join produto p on p.id = x.produto_id where x.tenant_id = $1 and x.pausado and x.motivo = $2 order by 1`, [m.banco.T, MOTIVO_FORA_DE_VENDA])).map((l) => l.nome);
    const fecharOCaso = (caso: string): Promise<unknown> => m.banco.q(`update atendimento_chamado set status = 'resolvido' where id = $1`, [caso]);
    /** Em São Paulo, os 5 dias do arroz e os 4 do feijão passam do máximo: às 11:00 o aviso chega à Nara. */
    const etiquetas = async (): Promise<{ arroz: string; aviso: Dita }> => {
      await m.noEstado('SP');
      const ficha = (nome: string, dias: number) => m.banco.novo('ficha_tecnica', { tenant_id: m.banco.T, nome, validade_dias: dias, etiqueta: JSON.stringify({ tipo: 'pronta' }) });
      const arroz = await ficha('Arroz cozido', 5);
      await ficha('Feijão pronto', 4);
      return { arroz, aviso: para(nara, await m.rodar(m.as('11:00'))) };
    };
    const diasDe = async (ficha: string): Promise<number> => (await m.banco.q(`select validade_dias from ficha_tecnica where id = $1`, [ficha]))[0].validade_dias;
    const saiu = async (tipo: string): Promise<string> => saiuDosAvisosDaCozinha((await m.avisosDe()).find((a) => a.tipo === tipo));

    describe('o produto recolhido', () => {
      const PEDIR = 'Pedir para Marina';
      const LOTE = 'Separar e conferir o lote: pimenta-do-reino moída Sabor da Serra';

      it('"Pedir para Marina" já é a autorização: vira a tarefa de hoje dela, uma só, toque quem tocar depois', async () => {
        const ditas = await recolheram();
        const [comecou, fim, ...mais] = await toca(gil, para(gil, ditas), PEDIR);
        expect([comecou.texto, mais]).toEqual(['Pedindo agora…', []]);
        expect(fim.texto).toMatch(/^✅ Feito às \d\d:\d\d\. /);
        expect(fim.texto).toContain(conferenciaPedida('Marina'));
        const dela = [{ quem: 'Marina', titulo: LOTE, data: HOJE, loja: m.banco.centro.id }];
        expect(await tarefas()).toEqual(dela);
        for (const u of [gil, paula]) expect(await ouviu(u, para(u, ditas), PEDIR)).toEqual([T.loteJaPedido('Marina')]);
        expect(await tarefas()).toEqual(dela);
      });

      it('o botão pede a quem ele dizia, mesmo depois de a cozinha passar a outra pessoa; quem saiu da loja não recebe nada', async () => {
        const doGil = para(gil, await recolheram());
        await m.banco.q(`update alimentos_config set responsavel_id = $2 where unidade_id = $1`, [m.banco.centro.id, m.quem.gente.Téo]);
        await m.rodar(m.as('11:05'));
        // O aviso aberto se refaz a cada volta, e agora diz Téo; a mensagem que Gil tem no celular continua dizendo Marina.
        expect((await m.avisosDe())[0].dados.quemConfere).toMatchObject({ nome: 'Téo' });
        await m.banco.q(`update colaborador set desligamento_data = '2026-12-21' where id = $1`, [m.quem.gente.Marina]);
        expect(await ouviu(gil, doGil, PEDIR)).toEqual([QUEM_CONFERIA_SAIU]);
        expect([await tarefas(), await m.c.pedidos()]).toEqual([[], []]);
        await m.banco.q(`update colaborador set desligamento_data = null where id = $1`, [m.quem.gente.Marina]);
        expect(feito(await toca(gil, doGil, PEDIR))).toContain(conferenciaPedida('Marina'));
        expect((await tarefas()).map((t) => t.quem)).toEqual(['Marina']);
      });

      it('com o lote já conferido, nada é pedido, com o aviso ainda aberto ou já fechado', async () => {
        const doGil = para(gil, await recolheram());
        const { recolhidos } = m.c.alimentos;
        const [r] = (await recolhidos.lista(gil, m.banco.centro.id)).itens;
        const { versao } = await recolhidos.abrir(gil, m.banco.centro.id, r.id);
        await recolhidos.conferir(gil, m.banco.centro.id, r.id, { resposta: 'outro', lote: 'CF-1', versao, pedido: randomUUID() } as any);
        const situacao = async () => (await m.avisosDe())[0].situacao;
        expect([await situacao(), await ouviu(gil, doGil, PEDIR)]).toEqual(['aberto', [await saiu('cozinha_recolhido')]]);
        await m.rodar(m.as('11:05'));
        expect([await situacao(), await ouviu(gil, doGil, PEDIR)]).toEqual(['resolvido', [await saiu('cozinha_recolhido')]]);
        expect(await tarefas()).toEqual([]);
        // Ver onde ele entra continua valendo.
        expect(feito(await toca(gil, doGil, 'Ver os pratos'))).toContain('Pelas fichas técnicas, vai em:');
      });

      it('"Ver os pratos": os das fichas técnicas, com a tela daquele produto naquela loja; nada sai de venda', async () => {
        const ditas = await recolheram();
        const [{ dados }] = await m.avisosDe();
        const link = { titulo: 'Abrir no Regem', url: `${APP}/operacao?aba=validades&parte=recolhidos&produto=${dados.recolhido}&loja=${m.banco.centro.id}` };
        for (const u of [gil, paula]) {
          const [r, ...mais] = await toca(u, para(u, ditas), 'Ver os pratos');
          expect([r.link, r.botoes, mais]).toEqual([link, undefined, []]);
          expect(r.texto).toMatch(/^\*Pimenta-do-reino moída Sabor da Serra\*\n\nPelas fichas técnicas, vai em:\n• .+\n• .+\n\nSe eles continuam à venda, quem decide é você\./);
          for (const nome of ['X-bacon especial', 'Batata com queijo']) expect(r.texto).toContain(`• ${nome}`);
        }
        expect([await travas(), await m.c.pedidos()]).toEqual([[], []]);
      });
    });

    describe('o cliente que passou mal', () => {
      it('"Ver o que juntei": o texto inteiro a quem tocou; na memória da conversa, que a IA lê, só uma frase sem nomes', async () => {
        const { caso, ditas } = await passouMal();
        const doGil = para(gil, ditas);
        const [r, ...mais] = await toca(gil, doGil, 'Ver o que juntei');
        expect([r.botoes, r.link, r.memoria, mais]).toEqual([undefined, undefined, NA_MEMORIA_DO_CASO, []]);
        for (const trecho of ['Ana Cozinha', 'X-bacon especial', '*O que fazer*', 'Vigilância: ']) expect(r.texto).toContain(trecho);
        expect(r.texto).not.toMatch(/Inventado|5521900000037/);
        // Fechado o caso, o que foi juntado continua lá, e a resposta diz que ele fechou.
        await fecharOCaso(caso);
        await m.rodar(m.as('10:35'));
        expect((await ouviu(gil, doGil, 'Ver o que juntei'))[0]).toMatch(/^Este caso já foi fechado em Atendimento\.\n\n/);
      });

      it('"Tirar de venda" pergunta prato por prato e não tira nada; confirmado um, o botão só pergunta do que resta', async () => {
        const { caso, ditas } = await passouMal();
        const doGil = para(gil, ditas);
        const perguntas = await toca(gil, doGil, 'Tirar de venda');
        const pratos = ['X-bacon especial', 'Batata com queijo'];
        expect(perguntas.map((d) => [d.texto.split('\n')[0], titulos(d)]).sort()).toEqual(pratos.map((p) => [`Tirar "${p}" de venda na Loja Centro.`, ['Tirar de venda', 'Agora não']]).sort());
        expect(await travas()).toEqual([]);

        const doBacon = perguntas.find((d) => d.texto.includes('X-bacon especial'))!;
        expect(feito(await toca(gil, doBacon, 'Tirar de venda'))).toMatch(/^✅ Feito às \d\d:\d\d\. "X-bacon especial": fora de venda/);
        expect(await travas()).toEqual(['X-bacon especial']);
        const [daBatata, ...mais] = await toca(gil, doGil, 'Tirar de venda');
        expect([daBatata.texto.split('\n')[0], mais]).toEqual(['Tirar "Batata com queijo" de venda na Loja Centro.', []]);
        await toca(gil, daBatata, 'Tirar de venda');
        expect([await travas(), await ouviu(paula, para(paula, ditas), 'Tirar de venda')]).toEqual([[...pratos].sort(), [PRATOS_JA_FORA]]);

        await fecharOCaso(caso);
        expect(await ouviu(gil, doGil, 'Tirar de venda')).toEqual([await saiu('cozinha_passou_mal')]);
      });

      it('com mais de três pratos no pedido, três perguntas, e os outros ditos pelo nome', async () => {
        const { ditas } = await passouMal(['Suco de laranja', 'Pudim da casa', 'Onion rings']);
        const l = await toca(gil, para(gil, ditas), 'Tirar de venda');
        expect(l.map((d) => titulos(d).length)).toEqual([2, 2, 2, 0]);
        const perguntados = l.slice(0, 3).map((d) => /^Tirar "(.+)" de venda na Loja Centro\./.exec(d.texto)?.[1]);
        const restam = ['X-bacon especial', 'Batata com queijo', 'Suco de laranja', 'Pudim da casa', 'Onion rings'].filter((n) => !perguntados.includes(n));
        expect([new Set(perguntados).size, restam.length]).toEqual([3, 2]);
        expect(l[3].texto).toMatch(/^Faltam 2 pratos deste pedido: /);
        for (const nome of restam) expect(l[3].texto).toContain(`"${nome}"`);
        expect(await travas()).toEqual([]);
      });
    });

    describe('a regra nova do estado', () => {
      const daRegra = async (): Promise<Dita> => {
        await m.noEstado('SP');
        return para(paula, await m.rodar(m.as('09:00')));
      };
      const calados = (): Promise<any[]> =>
        m.banco.q(
          `select colaborador_id::text as quem, escopo, alvo, motivo, (extract(epoch from ate) * 1000)::float8 as ate from mister_calado where tenant_id = $1 and desfeito_em is null and voltou_em is null`, [m.banco.T],
        );
      const mandados = (): Promise<any[]> => m.banco.q(`select btrim(c.nome) as nome, x.onde from alimentos_mandado x join colaborador c on c.id = x.colaborador_id where x.tenant_id = $1 and x.o_que = 'curso' order by 1`, [m.banco.T]);

      it('"Ver os rascunhos" diz quais são e leva à loja da regra; ler e assinar é na tela', async () => {
        const [r, ...mais] = await toca(paula, await daRegra(), 'Ver os rascunhos');
        expect(r.texto).toMatch(/^Prontos para você ler, na Loja Norte:\n• .+\n[\s\S]+Ler e assinar é na tela, com o seu PIN\.$/);
        expect([r.link, mais]).toEqual([{ titulo: 'Abrir no Regem', url: `${APP}/docs?aba=equipe&loja=${m.banco.norte.id}` }, []]);
      });

      it('"Me lembre na quinta" cala só este aviso, só para quem pediu, e ele volta naquele dia com os botões', async () => {
        const aviso = await daRegra();
        const [r, ...mais] = await toca(paula, aviso, 'Me lembre na quinta');
        // Sem o endereço do curso, só o presidente o guarda: não há o que oferecer.
        expect([r.texto, r.botoes, mais]).toEqual([expect.stringMatching(/^Certo\. Volto a falar disso .+, às 09:00, se ainda estiver assim\.$/), undefined, []]);
        const [{ id }] = await m.avisosDe();
        expect(await calados()).toEqual([{ quem: paula.colaboradorId, escopo: 'caso', alvo: id, motivo: 'agora_nao', ate: m.as('09:00', '2026-12-24').getTime() }]);
        expect((await m.banco.q(`select sinal, onde, assunto, ref from mister_sinal where tenant_id = $1`, [m.banco.T])).filter((s) => s.sinal === 'adiou')).toEqual([
          { sinal: 'adiou', onde: 'whatsapp', assunto: 'cozinha_regra_nova', ref: id },
        ]);

        const { db } = m.banco;
        const travasDoMister: any = { registrarGuardados: () => undefined, misterParado: async () => false, pedirVez: async () => ({ pode: true }) };
        const guardados = new MisterGuardadosService(db, m.c.ferramentas, m.paraVoce, m.avisos, m.c.numero, travasDoMister, new MisterPreferenciaService(db), m.c.propostas, m.c.entrada);
        const voltam = async (hora: string): Promise<Dita[]> => {
          await m.banco.q(`update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1`, [m.banco.T, m.as(hora, '2026-12-24')]);
          return m.c.dizendo(async () => void (await guardados.volta(m.as(hora, '2026-12-24'), m.banco.T)));
        };
        expect(await voltam('08:59')).toEqual([]);
        const deVolta = para(paula, await voltam('09:00'));
        expect(deVolta.texto).toMatch(/^Você pediu para eu voltar a falar disto:\n\n📋 A regra nova de São Paulo começa em 01\/02\./);
        expect(titulos(deVolta)[0]).toBe('Ver os rascunhos');
        expect(await voltam('09:01')).toEqual([]);
      });

      it('o "me lembre" tocado em Mister › Para você conta uma vez, como adiar', async () => {
        await daRegra();
        const [cartao] = (await m.paraVoce.daTela(paula, {})).itens as any[];
        const lembrar = cartao.botoes.find((b: any) => b.titulo === 'Me lembre na quinta');
        const { respostas } = await m.paraVoce.tocar(paula, cartao.id, lembrar.id);
        expect(respostas[0].texto).toMatch(/^Certo\. Volto a falar disso/);
        expect(await m.banco.q(`select sinal, onde, assunto from mister_sinal where tenant_id = $1`, [m.banco.T])).toEqual([{ sinal: 'adiou', onde: 'tela', assunto: 'cozinha_regra_nova' }]);
      });

      it('com o endereço guardado, o "me lembre" oferece mandar o curso a quem falta, e só manda depois do sim', async () => {
        await m.banco.q(`update alimentos_config set curso_onde = $2 where unidade_id = $1`, [m.banco.norte.id, CURSO]);
        const [r, ...mais] = await toca(paula, await daRegra(), 'Me lembre na quinta');
        expect([titulos(r), mais, await mandados()]).toEqual([['Pode mandar', 'Ainda não'], [], []]);
        expect(r.texto).toMatch(/^Certo\. Volto a falar disso .+\n\nEnquanto isso, dá para adiantar o curso:\n/);
        for (const nome of ['Diego', 'Luana']) expect(r.texto).toContain(nome);
        expect(feito(await toca(paula, r, 'Pode mandar'))).toMatch(/^✅ Feito às/);
        const foram = await mandados();
        expect(foram.map((x) => x.nome)).toEqual(expect.arrayContaining(['Diego', 'Luana']));
        expect(new Set(foram.map((x) => x.onde))).toEqual(new Set([CURSO]));
      });

      it('com a sessão esperando o PIN, o aviso é adiado do mesmo jeito, e o curso, que leva nomes, não é oferecido', async () => {
        await m.banco.q(`update alimentos_config set curso_onde = $2 where unidade_id = $1`, [m.banco.norte.id, CURSO]);
        await comPinNaSessao(paula);
        const [r, ...mais] = await toca(paula, await daRegra(), 'Me lembre na quinta');
        expect([r.texto, r.botoes, mais]).toEqual([expect.stringMatching(/^Certo\. Volto a falar disso .+ se ainda estiver assim\.$/), undefined, []]);
        expect([(await calados()).length, await m.c.pedidos()]).toEqual([1, []]);
      });
    });

    describe('a etiqueta e o prato', () => {
      const MUDAR = 'Mudar para 3 dias';

      it('"Mudar para 3 dias" muda o prazo que a mensagem mostrou, uma vez; "Ver os outros" diz os que também passam', async () => {
        const { arroz, aviso } = await etiquetas();
        const [outros, ...nada] = await toca(nara, aviso, 'Ver os outros');
        expect([outros.link, nada]).toEqual([{ titulo: 'Abrir no Regem', url: `${APP}/operacao?aba=etiquetas` }, []]);
        expect(outros.texto).toMatch(/^Também passa do máximo:\n• Feijão pronto\. /);
        expect(outros.texto).not.toContain('Arroz');

        const [comecou, fim, ...mais] = await toca(nara, aviso, MUDAR);
        expect([comecou.texto, mais]).toEqual(['Mudando agora…', []]);
        expect(fim.texto).toMatch(/^✅ Feito às \d\d:\d\d\. /);
        expect([fim.texto.includes(PRAZO_MUDADO), await diasDe(arroz)]).toEqual([true, 3]);
        expect(await ouviu(nara, aviso, MUDAR)).toEqual([await saiu('cozinha_cadastro')]);
        // O aviso sai da lista na volta seguinte, e o mesmo toque continua sem fazer nada.
        await m.rodar(m.as('12:30'));
        expect([(await m.avisosDe()).find((a) => a.tipo === 'cozinha_cadastro').situacao, await ouviu(nara, aviso, MUDAR), await diasDe(arroz)]).toEqual(['resolvido', [await saiu('cozinha_cadastro')], 3]);
      });

      it('o prazo que mudou depois da mensagem: o botão antigo não faz nada, e o cartão da tela já mostra o de agora', async () => {
        const { arroz, aviso } = await etiquetas();
        await m.banco.q(`update ficha_tecnica set validade_dias = 4 where id = $1`, [arroz]);
        expect([await ouviu(nara, aviso, MUDAR), await diasDe(arroz), await m.c.pedidos()]).toEqual([[await saiu('cozinha_cadastro')], 4, []]);
        await m.rodar(m.as('12:30'));
        expect([await ouviu(nara, aviso, MUDAR), await diasDe(arroz)]).toEqual([[await saiu('cozinha_cadastro')], 4]);
        const [cartao] = (await m.paraVoce.daTela(nara, {})).itens as any[];
        expect(cartao.titulo).toBe('A etiqueta de "Arroz cozido" sai com 4 dias');
        expect(feito(await pelaTela(nara, botao(cartao, MUDAR)))).toContain(PRAZO_MUDADO);
        expect(await diasDe(arroz)).toBe(3);
      });

      it('o prato sem informação: quem informa é a pessoa, na tela', async () => {
        await m.banco.produto('Molho picante');
        const informado = await m.banco.produto('X-salada');
        await m.banco.q(`update produto set alergenos_ajuste = $2, alcool = 'nao', cru = false where id = $1`, [informado, JSON.stringify({ conferido: true, contem: ['Leite'], podeConter: [] })]);
        const [r, ...mais] = await toca(gil, para(gil, await m.rodar(m.as('11:00'))), 'Abrir no Regem');
        expect([r.link, mais]).toEqual([{ titulo: 'Abrir no Regem', url: `${APP}/produtos?aba=avisos` }, []]);
        expect(r.texto).toMatch(/^Em Cadastros › Cardápio › Avisos ao cliente, procure "Molho picante" e diga o que ele leva\./);
      });
    });

    describe('quem pode, na hora do toque', () => {
      it('com a sessão esperando o PIN, no WhatsApp nada muda e nenhum nome sai; na tela dá para ver, e fazer continua esperando o PIN', async () => {
        const { ditas: doCaso } = await passouMal();
        const [caso, recolhido] = [para(gil, doCaso), para(gil, (await recolheram()).filter((d) => d.texto.includes('Anvisa')))];
        await comPinNaSessao(gil);
        const presos: [Dita, string][] = [[caso, 'Ver o que juntei'], [caso, 'Tirar de venda'], [recolhido, 'Pedir para Marina']];
        for (const [d, titulo] of presos) {
          const l = await toca(gil, d, titulo);
          expect([titulo, l[0].texto]).toEqual([titulo, TEXTOS_DA_SESSAO.botaoPedePin]);
          expect(JSON.stringify(l)).not.toMatch(/Ana Cozinha|X-bacon|Marina/);
        }
        expect(feito(await toca(gil, recolhido, 'Ver os pratos'))).toContain('Pelas fichas técnicas, vai em:');
        expect((await pelaTela(gil, botao(caso, 'Ver o que juntei')))[0].texto).toContain('Ana Cozinha');
        expect((await pelaTela(gil, botao(recolhido, 'Pedir para Marina')))[0].texto).toBe(TEXTOS_DA_SESSAO.botaoPedePin);
        // O único pedido que existe é o da sessão: nenhum toque deixou uma ação esperando.
        expect([await tarefas(), await travas(), (await m.c.pedidos()).map((p) => p.procedimento)]).toEqual([[], [], ['abrir_sessao']]);
        await m.banco.q(`update mister_vinculo set pin_ate = clock_timestamp() + interval '1 hour' where colaborador_id = $1`, [gil.colaboradorId]);
        expect(feito(await toca(gil, recolhido, 'Pedir para Marina'))).toContain(conferenciaPedida('Marina'));
      });

      it('também o prazo da etiqueta espera o PIN', async () => {
        const { arroz, aviso } = await etiquetas();
        await comPinNaSessao(nara);
        expect([(await ouviu(nara, aviso, 'Mudar para 3 dias'))[0], await diasDe(arroz)]).toEqual([TEXTOS_DA_SESSAO.botaoPedePin, 5]);
      });

      it('quem perdeu a tela do assunto, ou mudou de loja, não vê nem faz nada pelo botão antigo', async () => {
        const doGil = para(gil, await recolheram());
        const { ditas } = await passouMal();
        const doCaso = para(gil, ditas.filter((d) => d.texto.includes('passou mal')));
        const todos: [Dita, string][] = [[doGil, 'Pedir para Marina'], [doGil, 'Ver os pratos'], [doCaso, 'Ver o que juntei'], [doCaso, 'Tirar de venda']];
        const recusam = async (): Promise<void> => {
          for (const [d, titulo] of todos) expect([titulo, await ouviu(gil, d, titulo)]).toEqual([titulo, [NAO_E_MAIS_SEU]]);
        };
        await m.banco.q(`update colaborador set unidade_id = $2 where id = $1`, [gil.colaboradorId, m.banco.norte.id]);
        await recusam();
        await m.banco.q(`update colaborador set unidade_id = $2 where id = $1`, [gil.colaboradorId, m.banco.centro.id]);
        await m.perfil(gil, { checklist: false, pedidos: false, estoque: { ver: false, criar: false, editar: false, excluir: false } });
        await recusam();
        // Vê o Estoque e não muda nada nele: os pratos aparecem sem a oferta de tirar, e pedir a conferência diz de quem é.
        const soVe = JSON.stringify({ loja: false, estoque: { ver: true, criar: false, editar: false, excluir: false } });
        await m.banco.q(`update perfil_acesso set permissoes = permissoes || $2::jsonb where tenant_id = $1`, [m.banco.T, soVe]);
        expect(feito(await toca(gil, doGil, 'Ver os pratos'))).not.toContain('Para tirar');
        expect(feito(await toca(gil, doGil, 'Pedir para Marina'))).toMatch(/Quem muda o perfil é o presidente\.$/);
        expect([await tarefas(), await travas()]).toEqual([[], []]);
      });

      it('o botão de outra empresa e o que não é deste aviso não têm dono; com a peça desligada, ele diz isso', async () => {
        const doGil = para(gil, await recolheram());
        const vera = await m.banco.usuario(m.banco.T2, 'Vera Vizinha', 'presidente', null);
        await m.c.liga(vera);
        for (const titulo of titulos(doGil)) await expect(toca(vera, doGil, titulo)).rejects.toThrow('ninguém cuidou do botão');
        const [{ id }] = await m.avisosDe();
        for (const toque of ['tirar', 'juntei', 'mudar:5-3', 'lembrar'].map((t) => t.split(':')))
          await expect(m.c.toca(gil, [`${PREFIXO_DA_COZINHA}${toque[0]}`, id, ...toque.slice(1)].join(':'))).rejects.toThrow('ninguém cuidou do botão');
        delete process.env.SEGURANCA_DOS_ALIMENTOS;
        for (const titulo of titulos(doGil)) expect(await ouviu(gil, doGil, titulo)).toEqual([T.indisponivel]);
        expect(await tarefas()).toEqual([]);
      });

      it('o banco que não respondeu: o toque diz para tentar de novo, e não que o aviso saiu da lista', async () => {
        const doGil = para(gil, await recolheram());
        const erros = jest.fn();
        (m.c.cozinha as any).logger = { error: erros, warn: () => undefined };
        (m.c.alimentos.recolhidos as any).db = m.banco.queFalha('alimentos_recolhido');
        for (const titulo of titulos(doGil)) expect(await ouviu(gil, doGil, titulo)).toEqual([NAO_TRATEI]);
        expect([erros.mock.calls.length, await tarefas()]).toEqual([2, []]);
      });
    });
  });
}
