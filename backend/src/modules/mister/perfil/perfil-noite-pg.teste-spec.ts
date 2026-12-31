import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { hojeISO, somarDias } from '../../../common/data';
import { pelaRota } from '../../../common/pela-rota.teste-spec';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { FalhaDaIa } from '../../ia/ia-empresa.service';
import { MisterConversaConfigService } from '../mister-conversa-config.service';
import { MisterDecisaoService } from '../mister-decisao.service';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { comTelefone, donoDe, percebida } from './perfil-pg.teste-spec';
import { MisterPerfilController } from './perfil.controller';
import { MisterPerfilNoiteService } from './perfil.noite.service';
import { MisterPerfilService } from './perfil.service';
import type { PerfilNaTela } from './perfil.tela.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "PERCEBER O MEU JEITO" DE MADRUGADA, com o aplicativo inteiro e um banco de verdade. A IA é de mentira: o que ela devolve vem de cada teste, e o que
// ela recebeu fica anotado. Nada aqui gasta, e nada vai ao WhatsApp.

const DIA = 86_400_000;
const LISTA = 'Mostrar a lista de compras de manhã, entre 7h e 9h.';
/** O que a IA proporia com as respostas de `respondeuDeManha`: cinco às 8h e uma às 20h. */
const proposta = (o: Record<string, unknown> = {}) => ({ assunto: 'Compras', sobre: 'hora', frase: LISTA, sinais: ['aceitou'], contar: 'faixa', das: 7, as: 9, dia: '', vezes: 5, de: 6, ...o });
const RETRATO = 'Você costuma responder às compras de manhã.';

export function provaDaNoiteDoPerfil(bancada: () => Bancada): void {
  let b: Bancada;
  let noite: any;
  let decisao: any;
  const antes: Record<string, any> = {};
  /** O que foi para a IA, inteiro. */
  const pedidos: any[] = [];
  let responde: (n: number) => unknown = () => ({ propostas: [], retrato: '' });
  let uso = { entrada: 100, saida: 50, cacheEscrita: 0, cacheLeitura: 0 };

  const tela = (user: AuthUser, metodo = 'ver', o: { id?: string; body?: unknown } = {}): Promise<PerfilNaTela> =>
    pelaRota(b.peca(MisterPerfilController), metodo as any, { user, params: o.id ? { id: o.id } : {}, body: o.body });
  const casaLigada = async (lojas = 1): Promise<CasaDeTeste> => {
    const casa = await b.novaCasa(lojas);
    await b.peca(MisterConversaConfigService).salvar(casa.presidente, { perceberJeito: true } as any);
    await comTelefone(b, casa.presidente);
    return casa;
  };
  const respondeu = (u: AuthUser, assunto: string, dias: number, hora: number, sinal = 'aceitou') =>
    b.inserir('mister_sinal', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, sinal, onde: 'tela', assunto, em: new Date(`${somarDias(hojeISO(), -dias)}T${String(hora).padStart(2, '0')}:10:00-03:00`) });
  const respondeuDeManha = async (u: AuthUser, assunto = 'Compras') => {
    for (const d of [2, 3, 4, 5, 6]) await respondeu(u, assunto, d, 8);
    await respondeu(u, assunto, 7, 20);
  };
  const rodar = (casa: CasaDeTeste, em = new Date()): Promise<number> => noite.noite(em, casa.tenantId);
  const amanha = (dias = 1) => new Date(Date.now() + dias * DIA);
  const doPerfil = async (u: AuthUser) => (await b.q('select * from mister_perfil where tenant_id = $1 and colaborador_id = $2', [u.tenantId, u.colaboradorId]))[0];
  const linhasDe = (u: AuthUser): Promise<any[]> => b.q('select * from mister_perfil_linha where tenant_id = $1 and colaborador_id = $2 order by desde, id', [u.tenantId, u.colaboradorId]);

  beforeAll(() => {
    b = bancada();
    noite = b.peca(MisterPerfilNoiteService);
    decisao = b.peca(MisterDecisaoService);
    Object.assign(antes, { ia: noite.ia, iaDaDecisao: decisao.ia });
    const ia = {
      pedir: async (tenantId: string, p: any) => {
        pedidos.push({ tenantId, ...p });
        const r = await responde(pedidos.length);
        return { texto: typeof r === 'string' ? r : JSON.stringify(r), recusou: false, origem: 'empresa', uso, conteudo: [], parou: 'end_turn' };
      },
    };
    noite.ia = decisao.ia = ia;
  });
  beforeEach(() => {
    pedidos.length = 0;
    responde = () => ({ propostas: [proposta()], retrato: RETRATO });
    uso = { entrada: 100, saida: 50, cacheEscrita: 0, cacheLeitura: 0 };
  });
  afterAll(() => {
    noite.ia = antes.ia;
    decisao.ia = antes.iaDaDecisao;
  });

  describe('Perceber o meu jeito, de madrugada', () => {
    it('nasce desligado: com respostas novas, nada é lido nem gasto; no servidor da loja, a madrugada nem começa', async () => {
      const casa = await b.novaCasa(1);
      await comTelefone(b, casa.presidente);
      await respondeuDeManha(casa.presidente);
      expect(await rodar(casa)).toBe(0);
      expect([pedidos.length, await doPerfil(casa.presidente)]).toEqual([0, undefined]);
      const partes = [jest.spyOn(noite, 'limpar'), jest.spyOn(noite, 'noite')].map((s) => (s as jest.SpyInstance).mockResolvedValue(0 as never));
      process.env.EDGE_MODE = 'true';
      try {
        await noite.volta();
        expect(partes.map((s) => s.mock.calls.length)).toEqual([0, 0]);
        delete process.env.EDGE_MODE;
        await noite.volta();
        expect(partes.map((s) => s.mock.calls.length)).toEqual([1, 1]);
      } finally {
        delete process.env.EDGE_MODE;
        partes.forEach((s) => s.mockRestore());
      }
    });

    it('ligado: a conta é refeita, a inventada cai, a percebida ainda não vale, e a IA só viu contagem', async () => {
      const casa = await casaLigada();
      const dono = await b.pessoa(casa, 'presidente', { nome: 'Berenice Quintanilha' });
      const tel = await comTelefone(b, dono);
      await respondeuDeManha(dono);
      await tela(dono, 'dizer', { body: { assunto: 'Marketing', ordem: 'Só na quarta, perto do almoço.' } });
      responde = () => ({
        propostas: [proposta({ sobre: 'jeito', vezes: 9, de: 11 }), proposta({ assunto: 'Estoque', vezes: 3, de: 3 }), proposta({ sobre: 'quantidade', frase: 'Pode comprar sem me perguntar.' }), proposta()],
        retrato: RETRATO,
      });
      expect(await rodar(casa)).toBe(1);
      const t = await tela(dono);
      expect(t.percebi).toEqual([{ id: expect.any(String), assunto: 'Compras', sobre: 'hora', ordem: LISTA, vezes: 5, de: 6, provaDesde: somarDias(hojeISO(), -7), saiEm: somarDias(hojeISO(), 90) }]);
      expect(t).toMatchObject({ disse: [{ assunto: 'Marketing' }], retrato: { texto: RETRATO }, perceber: { ligado: true, falhouEm: null } });
      expect(t.perceber.ultimaEm).not.toBeNull();
      expect((await b.peca(MisterPerfilService).ativas(donoDe(dono))).map((l) => l.assunto)).toEqual(['Marketing']);

      expect(pedidos).toHaveLength(1);
      expect(pedidos[0]).toMatchObject({ tenantId: casa.tenantId, recurso: 'mister_perfil', prazoMs: 60_000 });
      const foi = JSON.stringify({ system: pedidos[0].system, messages: pedidos[0].messages });
      for (const nunca of ['Berenice', 'Quintanilha', tel, dono.colaboradorId, casa.tenantId, casa.lojas[0].id, casa.lojas[0].nome, 'almoço']) expect(foi).not.toContain(nunca);
      expect(JSON.parse(pedidos[0].messages[0].content)).toEqual({
        assuntos: [{ assunto: 'Compras', respostas: 6, sinais: [{ sinal: 'aceitou', vezes: 6, por_hora: { 8: 5, 20: 1 }, por_dia: expect.any(Object) }] }],
        ja_disse: [{ assunto: 'Marketing', sobre: 'hora' }],
      });
      // Ninguém mais vê, e quem não respondeu a nada não teve noite.
      expect(await tela(casa.presidente)).toMatchObject({ percebi: [], retrato: null, perceber: { ultimaEm: null } });
    });

    it('uma vez por noite, também com duas cópias juntas; sem resposta nova, a noite seguinte não gasta; com uma nova, a conta de ontem anda na mesma linha', async () => {
      const casa = await casaLigada();
      const dono = casa.presidente;
      await respondeuDeManha(dono);
      expect((await Promise.all([rodar(casa), rodar(casa)])).sort()).toEqual([0, 1]);
      expect(await rodar(casa)).toBe(0);
      expect(await rodar(casa, amanha())).toBe(0);
      expect(pedidos).toHaveLength(1);
      const [ontem] = (await tela(dono)).percebi;
      await respondeu(dono, 'Compras', 1, 8);
      // A IA não propõe nada hoje: a de ontem se refaz pelas respostas, e o resumo que não veio não apaga o de antes.
      responde = () => ({ propostas: [], retrato: '' });
      expect(await rodar(casa, amanha())).toBe(1);
      expect(await tela(dono)).toMatchObject({ percebi: [{ id: ontem.id, ordem: LISTA, vezes: 6, de: 7 }], retrato: { texto: RETRATO } });
    });

    it('a que ela recusou não volta por 90 dias, e a que ela confirmou não é proposta de novo', async () => {
      const casa = await casaLigada();
      const [dono, outro] = [casa.presidente, await b.pessoa(casa, 'presidente')];
      await comTelefone(b, outro);
      for (const u of [dono, outro]) await respondeuDeManha(u);
      expect(await rodar(casa)).toBe(2);
      const responder = async (u: AuthUser, sim: boolean) => tela(u, 'responder', { id: (await tela(u)).percebi[0].id, body: { sim } });
      expect(await responder(dono, false)).toMatchObject({ percebi: [], disse: [] });
      expect(await responder(outro, true)).toMatchObject({ percebi: [], disse: [{ ordem: LISTA }] });
      for (const u of [dono, outro]) await respondeu(u, 'Compras', 1, 20);
      responde = () => ({ propostas: [proposta({ vezes: 5, de: 7 })], retrato: '' });
      expect(await rodar(casa, amanha())).toBe(2);
      for (const u of [dono, outro]) expect((await tela(u)).percebi).toEqual([]);
      expect(pedidos[pedidos.length - 1].messages[0].content).toContain('ja_disse');
      // Passaram os 90 dias da recusa: pode propor de novo.
      await b.q("update mister_perfil_linha set decidida_em = decidida_em - interval '91 days' where colaborador_id = $1 and situacao = 'recusada'", [dono.colaboradorId]);
      await respondeu(dono, 'Compras', 0, 8);
      responde = () => ({ propostas: [proposta({ vezes: 6, de: 8 })], retrato: '' });
      expect(await rodar(casa, amanha(2))).toBe(1);
      expect((await tela(dono)).percebi).toMatchObject([{ vezes: 6, de: 8 }]);
    });

    it('a noite que falhou deixa tudo como estava e diz de quando é; a que volta a dar certo apaga o aviso', async () => {
      const casa = await casaLigada();
      const dono = casa.presidente;
      await respondeuDeManha(dono);
      await rodar(casa);
      const boa = await tela(dono);
      await respondeu(dono, 'Compras', 1, 8);
      const erros: [() => unknown, string][] = [
        [() => 'não consegui montar a resposta', 'resposta_invalida'],
        [() => Promise.reject(new FalhaDaIa('indisponivel', 'empresa' as any)), 'indisponivel'],
        [() => Promise.reject(new Error('a rede caiu')), 'erro'],
      ];
      for (const [i, [falha, motivo]] of erros.entries()) {
        responde = falha;
        expect(await rodar(casa, amanha(i + 1))).toBe(0);
        expect((await doPerfil(dono)).noite_falha).toBe(motivo);
        const t = await tela(dono);
        expect(t).toMatchObject({ percebi: boa.percebi, retrato: boa.retrato, perceber: { ultimaEm: boa.perceber.ultimaEm } });
        expect(t.perceber.falhouEm!.slice(0, 10)).toBe(amanha(i + 1).toISOString().slice(0, 10));
      }
      responde = () => ({ propostas: [], retrato: '' });
      expect(await rodar(casa, amanha(4))).toBe(1);
      expect((await tela(dono)).perceber.falhouEm).toBeNull();
    });

    it('o teto do dia segura antes de chamar a IA, para a empresa inteira, e conta o que a própria noite gastou', async () => {
      const casa = await casaLigada();
      const [um, dois] = [casa.presidente, await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id })];
      await comTelefone(b, dois);
      for (const u of [um, dois]) await respondeuDeManha(u);
      const gasto = (recurso: string) =>
        b.q(`insert into ia_uso_dia (tenant_id, dia, recurso, provedor, modelo, origem, chamadas, tokens_entrada, tokens_saida) values ($1, $2::date, $3, 'anthropic', 'claude-haiku-5-5', 'lojista', 1, 1000000, 0)`, [casa.tenantId, hojeISO(), recurso]);
      await gasto('mister_perfil');
      expect(await rodar(casa)).toBe(0);
      expect(pedidos).toHaveLength(0);
      for (const u of [um, dois]) expect((await doPerfil(u)).noite_falha).toBe('teto_do_dia');
      expect((await tela(um)).perceber.falhouEm).not.toBeNull();
      // O gasto das outras partes do Mister não entra nesta conta; o desta noite, sim.
      await b.q('delete from ia_uso_dia where tenant_id = $1', [casa.tenantId]);
      await gasto('mister_perguntas');
      uso = { entrada: 10_000_000, saida: 0, cacheEscrita: 0, cacheLeitura: 0 };
      expect(await rodar(casa, amanha())).toBe(1);
      expect(pedidos).toHaveLength(1);
      // Sem chave, a segunda pessoa nem tenta.
      pedidos.length = 0;
      responde = () => Promise.reject(new FalhaDaIa('sem_chave', null));
      for (const u of [um, dois]) await respondeu(u, 'Compras', 1, 8);
      expect(await rodar(casa, amanha(2))).toBe(0);
      expect(pedidos).toHaveLength(1);
    });

    it('o que a pessoa faz enquanto a IA lê vale mais: "Apagar tudo" não é desfeito pela noite, e o que ela disse não é proposto', async () => {
      const casa = await casaLigada();
      const [apaga, diz] = [casa.presidente, await b.pessoa(casa, 'presidente')];
      await comTelefone(b, diz);
      await respondeuDeManha(apaga);
      responde = async () => (await tela(apaga, 'apagarTudo'), { propostas: [proposta()], retrato: RETRATO });
      expect(await rodar(casa)).toBe(0);
      expect(await tela(apaga)).toMatchObject({ percebi: [], retrato: null, mudou: [] });

      await respondeuDeManha(diz);
      responde = async () => (await tela(diz, 'dizer', { body: { assunto: 'Compras', sobre: 'hora', ordem: 'De tarde, depois das 15h.' } }), { propostas: [proposta()], retrato: '' });
      expect(await rodar(casa)).toBe(1);
      expect(await tela(diz)).toMatchObject({ percebi: [], disse: [{ ordem: 'De tarde, depois das 15h.' }] });
    });

    it('"Apagar tudo" recomeça a conta: as respostas de antes não trazem de volta o que ela apagou', async () => {
      const casa = await casaLigada();
      const dono = casa.presidente;
      await respondeuDeManha(dono);
      await rodar(casa);
      await tela(dono, 'responder', { id: (await tela(dono)).percebi[0].id, body: { sim: false } });
      const fim = await tela(dono, 'apagarTudo');
      expect(fim.porAssunto!.every((a) => a.respostas === 0)).toBe(true);
      expect(await rodar(casa, amanha())).toBe(0);
      // Uma resposta nova conta sozinha: ainda é pouco para ler.
      await b.inserir('mister_sinal', { tenant_id: dono.tenantId, colaborador_id: dono.colaboradorId, sinal: 'aceitou', onde: 'tela', assunto: 'Compras' });
      expect((await tela(dono)).porAssunto!.find((a) => a.area === 'Compras')!.respostas).toBe(1);
      expect(await rodar(casa, amanha())).toBe(0);
      expect(pedidos).toHaveLength(1);
    });

    it('só entra quem fala com o Mister agora: telefone desligado, inativa, excluída e rebaixada ficam de fora; o gerente, só com as áreas dele', async () => {
      const casa = await casaLigada();
      const nova = async (ligada = true) => {
        const u = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
        if (ligada) await comTelefone(b, u);
        await respondeuDeManha(u);
        return u;
      };
      const [semTelefone, inativa, excluida, rebaixada, fica] = [await nova(false), await nova(), await nova(), await nova(), await nova()];
      await b.q("update colaborador set status = 'inativo' where id = $1", [inativa.colaboradorId]);
      await b.q('update colaborador set deleted_at = now() where id = $1', [excluida.colaboradorId]);
      const funcao = await b.inserir('funcao', { tenant_id: casa.tenantId, nome: `Função ${randomUUID()}`, categoria: 'supervisao' });
      await b.q('update colaborador set funcao_id = $2, perfil_acesso_id = null where id = $1', [rebaixada.colaboradorId, funcao.id]);
      await respondeuDeManha(fica, 'Financeiro');
      responde = () => ({ propostas: [proposta({ assunto: 'Financeiro' }), proposta()], retrato: '' });
      expect(await rodar(casa)).toBe(1);
      expect(pedidos).toHaveLength(1);
      expect(pedidos[0].messages[0].content).not.toContain('Financeiro');
      expect((await tela(fica)).percebi.map((l) => l.assunto)).toEqual(['Compras']);
      for (const u of [semTelefone, inativa, excluida, rebaixada]) expect(await doPerfil(u)).toBeUndefined();
    });
  });

  describe('a limpeza do dia', () => {
    const tudoDe = async (u: AuthUser) => {
      await b.inserir('mister_perfil', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId });
      await tela(u, 'dizer', { body: { assunto: 'Compras', ordem: 'Só na quarta, perto do almoço.' } });
    };
    const quantas = (u: AuthUser): Promise<number[]> =>
      Promise.all(['mister_perfil', 'mister_perfil_linha', 'mister_perfil_mudanca'].map(async (t) => Number((await b.q(`select count(*)::int as n from ${t} where colaborador_id = $1`, [u.colaboradorId]))[0].n)));

    it('a que ninguém confirmou em 90 dias sai e fica dita em "O que mudou"; o que já não vale há seis meses se apaga', async () => {
      const casa = await b.novaCasa(1);
      const u = casa.presidente;
      const vence = await b.inserir('mister_perfil_linha', percebida(u, { rever_em: hojeISO() }));
      const segue = await b.inserir('mister_perfil_linha', percebida(u, { sobre: 'jeito', chave: 'Compras|jeito|faixa', ordem: 'Mandar tudo junto às 8h.' }));
      const ha = (dias: number) => new Date(Date.now() - dias * DIA);
      const [velha, nova] = [await b.inserir('mister_perfil_linha', percebida(u, { situacao: 'recusada', decidida_em: ha(181) })), await b.inserir('mister_perfil_linha', percebida(u, { situacao: 'recusada', decidida_em: ha(20) }))];
      for (const d of [181, 20]) await b.inserir('mister_perfil_mudanca', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, em: ha(d), quem: 'pessoa', onde: 'tela', acao: 'recusou', assunto: 'Compras', antes: LISTA });
      expect((await tela(u)).percebi.map((l) => l.id)).toEqual([segue.id]);
      await noite.limpar(new Date(), casa.tenantId);
      await noite.limpar(new Date(), casa.tenantId);
      const t = await tela(u);
      expect(t.percebi.map((l) => l.id)).toEqual([segue.id]);
      expect(t.mudou).toHaveLength(2);
      expect(t.mudou[0]).toMatchObject({ texto: 'Saiu sem a sua resposta: Mostrar a lista de compras às 8h.', como: 'o Mister tirou sozinho, depois de 90 dias', desfaz: false });
      expect((await linhasDe(u)).map((l) => l.id).sort()).toEqual([vence.id, segue.id, nova.id].sort());
      expect((await linhasDe(u)).some((l) => l.id === velha.id)).toBe(false);
    });

    it('quem saiu da empresa não deixa perfil, com a parte da IA ligada ou não; quem mudou de nível mantém o dele; a de outra empresa não é tocada', async () => {
      const [casa, outra] = [await b.novaCasa(1), await b.novaCasa(1)];
      const [inativa, excluida, rebaixada, fica] = [await b.pessoa(casa, 'gerente'), await b.pessoa(casa, 'gerente'), await b.pessoa(casa, 'gerente'), casa.presidente];
      const deFora = await b.pessoa(outra, 'gerente');
      for (const u of [inativa, excluida, rebaixada, fica, deFora]) await tudoDe(u);
      const funcao = await b.inserir('funcao', { tenant_id: casa.tenantId, nome: `Função ${randomUUID()}`, categoria: 'supervisao' });
      for (const id of [inativa, deFora]) await b.q("update colaborador set status = 'inativo' where id = $1", [id.colaboradorId]);
      await b.q('update colaborador set deleted_at = now() where id = $1', [excluida.colaboradorId]);
      await b.q('update colaborador set funcao_id = $2, perfil_acesso_id = null where id = $1', [rebaixada.colaboradorId, funcao.id]);
      await noite.limpar(new Date(), casa.tenantId);
      expect(await Promise.all([inativa, excluida, rebaixada, fica, deFora].map(quantas))).toEqual([[0, 0, 0], [0, 0, 0], [1, 1, 1], [1, 1, 1], [1, 1, 1]]);
      // Apagada do banco, leva tudo junto. E a empresa que saiu não deixa o de ninguém.
      await repetirNoImpasse(() => b.q('delete from colaborador where id = $1', [rebaixada.colaboradorId]), { tentativas: 8 });
      expect(await quantas(rebaixada)).toEqual([0, 0, 0]);
      await b.q('update empresa set deleted_at = now() where id = $1', [casa.tenantId]);
      await noite.limpar(new Date(), casa.tenantId);
      expect(await quantas(fica)).toEqual([0, 0, 0]);
    });
  });

  it('a escolha em teste lê o que a pessoa disse por assunto, nunca o que ele só percebeu, e "O que ela faria" mostra a frase dela', async () => {
    const casa = await b.novaCasa(1);
    const dono = casa.presidente;
    await comTelefone(b, dono);
    await b.peca(MisterConversaConfigService).salvar(dono, { iaDecide: 'teste' } as any);
    await b.inserir('mister_perfil_linha', percebida(dono));
    const { disse: [minha] } = await tela(dono, 'dizer', { body: { assunto: 'Tecnologia e dados', ordem: 'Impressora parada, só na tela.' } });
    const aviso = await b.inserir('mister_aviso', { tenant_id: casa.tenantId, unidade_id: casa.lojas[0].id, tipo: 'impressora', chave: 'srv:1', titulo: 'Impressora da cozinha parada' });
    await b.inserir('mister_diario', { tenant_id: casa.tenantId, unidade_id: casa.lojas[0].id, colaborador_id: dono.colaboradorId, origem: 'aviso', assunto: 'impressora', ref: aviso.id, fase: 'abriu', decisao: 'agora' });
    // O que ela diz depois do aviso não explica a escolha daquela hora.
    await new Promise((ok) => setTimeout(ok, 5));
    await tela(dono, 'dizer', { body: { assunto: 'Estoque', ordem: 'Só na sexta.' } });
    responde = (n) => (n === 1 ? { importa: 90, sem_fazer: 'A cozinha para.', espera_horas: 0 } : { decisoes: [{ id: 'a1', destino: 'tela', quer: 20, motivo: 'Você pediu para deixar na tela.', pesou: 'p1' }] });
    expect(await decisao.decidir(casa.tenantId)).toBe(1);
    expect(JSON.parse(pedidos[1].messages[0].content).pessoa.disse).toEqual([expect.objectContaining({ codigo: 'p1', texto: 'Tecnologia e dados: Impressora parada, só na tela.' })]);
    expect((await decisao.daTela(dono)).itens).toMatchObject([{ destino: 'tela', pesou: 'Tecnologia e dados: Impressora parada, só na tela.' }]);
    await tela(dono, 'apagar', { id: minha.id });
    expect((await decisao.daTela(dono)).itens[0].pesou).toBeNull();
  });
}
