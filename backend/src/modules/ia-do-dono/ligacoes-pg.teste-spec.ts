import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO, somarDias } from '../../common/data';
import type { Bancada, CasaDeTeste } from '../mister/quadro/bancada.teste-spec';
import { comPin } from '../mister/autorizacoes/semente.teste-spec';
import { abrirAChave, casaComPin, clienteDaIa, PIN, recusou, type ClienteDaIa, type PortaDeTeste } from './a-porta.teste-spec';
import { IaDoDonoRotina } from './ia-do-dono.rotina';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O PRESIDENTE FAZ NA TELA: ligar, mudar, renovar, religar e desligar, os ajustes, o pedido do gerente, o quadro e "O que ela leu".

const LE_PEDIDOS = { relatorios_vendas: true } as any;

export function provaDasLigacoes(bancada: () => Bancada, porta: () => PortaDeTeste): void {
  describe('as ligações e a tela', () => {
    let b: Bancada, c: ClienteDaIa, fechar: () => void;
    const hoje = hojeISO();
    beforeAll(() => {
      fechar = abrirAChave();
      b = bancada();
      c = clienteDaIa(b, porta);
    });
    afterAll(() => fechar());

    const nova = (u: AuthUser, o: Record<string, unknown> = {}) => ({ id: randomUUID(), ia: 'claude', pessoaId: u.colaboradorId, assuntos: ['vendas'], entendi: true, pin: PIN, ...o });
    const daCasa = async (casa: CasaDeTeste): Promise<number> => (await b.q('select count(*)::int as n from ia_dono_ligacao where tenant_id = $1', [casa.tenantId]))[0].n;

    it('ligar: só o presidente, com tudo no lugar e com o PIN dele', async () => {
      const casa = await casaComPin(b), gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id, permissoes: LE_PEDIDOS });
      const outraCasa = await casaComPin(b, 1), semLoja = await b.pessoa(casa, 'gerente', { permissoes: LE_PEDIDOS });
      const u = casa.presidente;
      const casos: [string, AuthUser, Record<string, unknown>, [number, string]][] = [
        ['o gerente', gerente, {}, [403, 'SO_PRESIDENTE']],
        ['sem o id da tentativa', u, { id: 'x' }, [400, 'FALTA_O_ID']],
        ['uma IA que eu não conheço', u, { ia: 'outra' }, [400, 'IA_INVALIDA']],
        ['sem a pessoa', u, { pessoaId: null }, [400, 'FALTA_A_PESSOA']],
        ['sem assunto', u, { assuntos: [] }, [400, 'ASSUNTOS_INVALIDOS']],
        ['assunto que não existe', u, { assuntos: ['clientes'] }, [400, 'ASSUNTOS_INVALIDOS']],
        ['sem marcar que entendeu', u, { entendi: false }, [400, 'FALTA_ENTENDER']],
        ['um campo a mais', u, { unidadeId: casa.lojas[0].id }, [400, 'CAMPO_A_MAIS']],
        ['a pessoa de outra empresa', u, { pessoaId: outraCasa.presidente.colaboradorId }, [400, 'PESSOA_SEM_ACESSO']],
        ['o gerente sem loja', u, { pessoaId: semLoja.colaboradorId, assuntos: ['pedidos'] }, [400, 'PESSOA_SEM_LOJA']],
        ['o que o gerente não vê na tela dele', u, { pessoaId: gerente.colaboradorId, assuntos: ['pedidos', 'vendas'] }, [400, 'ASSUNTO_FORA_DO_ACESSO']],
        ['sem o PIN', u, { pin: undefined }, [400, 'FALTA_PIN']],
        ['o PIN de quatro números', u, { pin: '1234' }, [400, 'PIN_FORMATO']],
        ['o PIN errado', u, { pin: '730952' }, [403, 'PIN_ERRADO']],
      ];
      for (const [caso, quem, o, espera] of casos) expect([caso, ...(await recusou(() => c.naTela('criar', quem, { body: nova(quem, o) })))]).toEqual([caso, ...espera]);
      expect([await daCasa(casa), (await c.trilha(casa.tenantId)).filter((x) => x.acao.includes('ligada')).length]).toEqual([0, 0]);
      // Sem PIN de aprovação criado, não há como ligar.
      const semPin = await b.novaCasa(1);
      expect(await recusou(() => c.naTela('criar', semPin.presidente, { body: nova(semPin.presidente) }))).toEqual([403, 'SEM_PIN']);
    });

    it('o endereço aparece uma vez, o banco e a trilha não o têm, e a mesma tentativa não cria outra', async () => {
      const casa = await casaComPin(b), u = casa.presidente, corpo = nova(u, { assuntos: ['estoque', 'vendas'] });
      const juntas = await Promise.all([1, 2, 3].map(() => c.naTela('criar', u, { body: corpo })));
      expect([juntas.filter((r) => r.endereco).length, juntas.filter((r) => r.repetida).length, await daCasa(casa)]).toEqual([1, 2, 1]);
      const criada = juntas.find((r) => r.endereco), codigo = new URL(criada.endereco).pathname.split('/').at(-1) as string;
      expect([codigo.length, criada.ate]).toEqual([43, somarDias(hoje, 90)]);
      const guardado = JSON.stringify([await c.linha(corpo.id), await c.trilha(casa.tenantId), await c.naTela('quadro', u)]);
      expect([guardado.includes(codigo), guardado.includes(PIN)]).toEqual([false, false]);
      expect(await c.naTela('criar', u, { body: { ...corpo, pin: undefined } })).toEqual({ id: corpo.id, endereco: null, repetida: true, ate: criada.ate });
      expect(await recusou(() => c.naTela('criar', u, { body: { ...corpo, assuntos: ['contas'] } }))).toEqual([409, 'ID_JA_USADO']);
      const [linha] = await c.trilha(casa.tenantId);
      expect([linha.actor_id, linha.entidade_id, linha.detalhe]).toEqual([u.colaboradorId, corpo.id, { ia: 'claude', pessoa: u.nome, assuntos: ['vendas', 'estoque'], ate: criada.ate, limiteHora: 60 }]);
    });

    it('a do gerente nasce presa à loja dele e fecha o pedido que ele fez', async () => {
      const casa = await casaComPin(b), gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id, permissoes: LE_PEDIDOS, nome: 'Marina Teste' });
      expect(await recusou(() => c.naTela('pedir', casa.presidente, { body: { ia: 'claude' } }))).toEqual([403, 'SO_GERENTE_PEDE']);
      expect(await recusou(() => c.naTela('pedir', gerente, { body: { ia: 'gemini' } }))).toEqual([400, 'IA_INVALIDA']);
      const juntos = await Promise.all([1, 2].map(() => c.naTela('pedir', gerente, { body: { ia: 'claude' } })));
      expect(juntos.map((r) => r.repetido).sort()).toEqual([false, true]);
      await c.naTela('pedir', gerente, { body: { ia: 'chatgpt' } });
      expect(await c.naTela('quadro', gerente)).toEqual({ presidente: false, loja: casa.lojas[1].nome, pedidas: ['chatgpt', 'claude'] });

      const q = await c.naTela('quadro', casa.presidente);
      expect(q.pedidos.map((p: any) => [p.ia, p.pessoaId, p.nome, p.loja])).toEqual([['claude', gerente.colaboradorId, 'Marina Teste', casa.lojas[1].nome], ['chatgpt', gerente.colaboradorId, 'Marina Teste', casa.lojas[1].nome]]);
      expect(await recusou(() => c.naTela('recusar', gerente, { params: { id: q.pedidos[1].id } }))).toEqual([403, 'SO_PRESIDENTE']);
      for (let i = 0; i < 2; i++) expect(await c.naTela('recusar', casa.presidente, { params: { id: q.pedidos[1].id } })).toEqual({ id: q.pedidos[1].id, situacao: 'agora_nao' });
      const l = await c.ligar(casa.presidente, { dona: gerente, assuntos: ['pedidos'] });
      expect((await c.linha(l.id)).unidade_id).toBe(casa.lojas[1].id);
      expect(await c.naTela('quadro', gerente)).toMatchObject({ pedidas: [] });
      expect(await recusou(() => c.naTela('recusar', casa.presidente, { params: { id: q.pedidos[0].id } }))).toEqual([409, 'PEDIDO_FECHADO']);
      expect(await recusou(() => c.naTela('recusar', casa.presidente, { params: { id: randomUUID() } }))).toEqual([404, 'PEDIDO_NAO_ENCONTRADO']);
      expect((await c.trilha(casa.tenantId)).map((x) => x.acao.replace(/^.*ia_do_dono[._]?/, ''))).toHaveLength(4);
    });

    it('mudar, renovar e religar pedem o PIN, a versão que a pessoa viu e a hora certa', async () => {
      const casa = await casaComPin(b), u = casa.presidente, outra = await casaComPin(b, 1);
      const l = await c.ligar(u, { assuntos: ['vendas'] });
      const na = (metodo: string, body: Record<string, unknown>, quem = u, id = l.id) => c.naTela(metodo, quem, { params: { id }, body });
      for (const metodo of ['mudar', 'renovar', 'religar']) {
        const corpo = { ...(metodo === 'mudar' ? { assuntos: ['pedidos'] } : metodo === 'religar' ? { porque: 'pergunta' } : {}), versao: 1, pin: PIN };
        expect([metodo, ...(await recusou(() => na(metodo, corpo, outra.presidente)))]).toEqual([metodo, 404, 'LIGACAO_NAO_ENCONTRADA']);
        expect([metodo, ...(await recusou(() => na(metodo, corpo, u, 'x')))]).toEqual([metodo, 404, 'LIGACAO_NAO_ENCONTRADA']);
        expect([metodo, ...(await recusou(() => na(metodo, { ...corpo, versao: 7 })))]).toEqual([metodo, 409, 'VERSAO_DE_ANTES']);
        expect([metodo, ...(await recusou(() => na(metodo, { ...corpo, versao: '1' })))]).toEqual([metodo, 400, 'FALTA_A_VERSAO']);
      }
      expect(await recusou(() => na('mudar', { assuntos: ['pedidos'], versao: 1 }))).toEqual([400, 'FALTA_PIN']);
      expect(await na('mudar', { assuntos: ['contas', 'pedidos'], versao: 1, pin: PIN })).toEqual({ id: l.id, assuntos: ['pedidos', 'contas'], versao: 2 });
      // Igual ao que já é: nada a fazer, nem PIN.
      expect(await na('mudar', { assuntos: ['pedidos', 'contas'], versao: 2 })).toEqual({ id: l.id, assuntos: ['pedidos', 'contas'], versao: 2 });
      expect(await recusou(() => na('renovar', { versao: 2, pin: PIN }))).toEqual([409, 'AINDA_NAO_VENCE']);
      expect(await recusou(() => na('religar', { versao: 2, pin: PIN, porque: 'pergunta' }))).toEqual([409, 'NAO_ESTA_PARADA']);

      // A sete dias do fim, o prazo novo soma ao que falta; vencida, conta de hoje.
      await c.noPrazo(l.id, -83, 7);
      expect(await na('renovar', { versao: 2, pin: PIN })).toEqual({ id: l.id, ate: somarDias(hoje, 97), versao: 3 });
      await c.noPrazo(l.id, -100, -10);
      expect(await na('renovar', { versao: 3, pin: PIN })).toEqual({ id: l.id, ate: somarDias(hoje, 90), versao: 4 });

      await b.q(`update ia_dono_ligacao set parou_em = clock_timestamp(), parou_por = 'limite', parou_com = 61, parou_limite = 60 where id = $1`, [l.id]);
      for (const porque of ['porque sim', undefined]) expect(await recusou(() => na('religar', { versao: 4, pin: PIN, porque }))).toEqual([400, 'FALTA_O_PORQUE']);
      expect(await recusou(() => na('renovar', { versao: 4, pin: PIN }))).toEqual([409, 'LIGACAO_PARADA']);
      expect(await na('religar', { versao: 4, pin: PIN, porque: 'pergunta' })).toEqual({ id: l.id, versao: 5, ligarDeNovo: false });
      expect((await c.trilha(casa.tenantId)).map((x) => x.detalhe).slice(1)).toEqual([
        { ia: 'claude', de: ['vendas'], para: ['pedidos', 'contas'] }, { ia: 'claude', de: somarDias(hoje, 7), para: somarDias(hoje, 97) }, { ia: 'claude', de: somarDias(hoje, -10), para: somarDias(hoje, 90) },
        { ia: 'claude', porque: 'pergunta', parouPor: 'limite' },
      ]);
      await c.naTela('desligar', u, { params: { id: l.id } });
      expect(await recusou(() => na('mudar', { assuntos: ['vendas'], versao: 6, pin: PIN }))).toEqual([409, 'LIGACAO_DESLIGADA']);
      expect(await recusou(() => c.naTela('desligar', outra.presidente, { params: { id: l.id } }))).toEqual([404, 'LIGACAO_NAO_ENCONTRADA']);
    });

    it('dois presidentes mudando ao mesmo tempo: só o primeiro grava, e o PIN errado dez vezes trava o dia', async () => {
      const casa = await casaComPin(b, 1), u = casa.presidente, segundo = await b.pessoa(casa, 'presidente');
      await comPin(b, segundo);
      const l = await c.ligar(u, { assuntos: ['vendas'] });
      const juntos = await Promise.allSettled([['pedidos', u], ['estoque', segundo]].map(([a, quem]) => c.naTela('mudar', quem as AuthUser, { params: { id: l.id }, body: { assuntos: [a], versao: 1, pin: PIN } })));
      expect(juntos.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await c.linha(l.id)).versao).toBe(2);

      const erros = await Promise.all(Array.from({ length: 14 }, () => recusou(() => c.naTela('mudar', u, { params: { id: l.id }, body: { assuntos: ['contas'], versao: 2, pin: '730952' } }))));
      expect(erros.filter(([, codigo]) => codigo === 'PIN_ERRADO').length + erros.filter(([, codigo]) => codigo === 'PIN_BLOQUEADO').length).toBe(10);
      expect(erros.filter(([, codigo]) => codigo === 'PIN_TRAVADO')).toHaveLength(4);
      // Travado, nem o PIN certo passa; e desligar continua a um toque.
      expect(await recusou(() => c.naTela('mudar', u, { params: { id: l.id }, body: { assuntos: ['contas'], versao: 2, pin: PIN } }))).toEqual([403, 'PIN_TRAVADO']);
      expect(await c.naTela('desligar', u, { params: { id: l.id } })).toEqual({ id: l.id, desligada: true });
    });

    it('os ajustes: os valores da lista, a versão, e o PIN só para passar a incluir a 99', async () => {
      const casa = await casaComPin(b, 1), u = casa.presidente, gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const padrao = { valeDias: 90, limiteHora: 60, venda99: false, versao: 0 };
      const casos: [Record<string, unknown>, [number, string]][] = [
        [{ valeDias: 365 }, [400, 'PRAZO_INVALIDO']], [{ limiteHora: 6000 }, [400, 'LIMITE_INVALIDO']], [{ versao: 3 }, [409, 'VERSAO_DE_ANTES']], [{ versao: undefined }, [400, 'FALTA_A_VERSAO']],
        [{ ifood: true }, [400, 'CAMPO_A_MAIS']], [{ venda99: true }, [400, 'FALTA_PIN']], [{ venda99: true, pin: '730952' }, [403, 'PIN_ERRADO']],
      ];
      for (const [o, espera] of casos) expect([o, ...(await recusou(() => c.naTela('ajustar', u, { body: { ...padrao, ...o } })))]).toEqual([o, ...espera]);
      expect((await recusou(() => c.naTela('ajustar', u, { body: { ...padrao, venda99: 'sim' } })))[0]).toBe(400);
      expect(await recusou(() => c.naTela('ajustar', gerente, { body: padrao }))).toEqual([403, 'SO_PRESIDENTE']);
      const l = await c.ligar(u);
      expect(await c.naTela('ajustar', u, { body: { ...padrao, valeDias: 30, venda99: true, pin: PIN } })).toEqual({ valeDias: 30, limiteHora: 60, venda99: true, versao: 1 });
      // Continuar com a 99, ou tirar, não pede PIN.
      expect(await c.naTela('ajustar', u, { body: { valeDias: 180, limiteHora: 120, venda99: true, versao: 1 } })).toMatchObject({ versao: 2 });
      expect(await c.naTela('ajustar', u, { body: { valeDias: 180, limiteHora: 120, venda99: false, versao: 2 } })).toMatchObject({ versao: 3 });
      // O prazo é da ligação nova: a que já existe segue com o dela.
      expect((await c.naTela('criar', u, { body: nova(u) })).ate).toBe(somarDias(hoje, 180));
      expect(await c.linha(l.id)).toMatchObject({ vale_dias: 90 });
    });

    it('o quadro: cada ligação com a situação, a semana e o que falta, a que pede a pessoa primeiro', async () => {
      const casa = await casaComPin(b), u = casa.presidente, gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id, permissoes: LE_PEDIDOS, nome: 'Marina Teste' });
      const semAcesso = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id, permissoes: LE_PEDIDOS, nome: 'Paulo Teste' });
      const A = await c.ligar(u, { ia: 'chatgpt' }), B = await c.ligar(u), C = await c.ligar(u), D = await c.ligar(u, { dona: gerente, assuntos: ['pedidos'] }), E = await c.ligar(u, { dona: semAcesso, assuntos: ['pedidos'] }), F = await c.ligar(u);
      const t = await c.entrar(A);
      await c.consultar(A, t.access_token, 'pedidos');
      await c.consultar(A, t.access_token, 'clientes');
      await b.q(`update ia_dono_ligacao set parou_em = $2, parou_por = 'limite', parou_com = 61, parou_limite = 60 where id = $1`, [A.id, new Date(`${somarDias(hoje, -1)}T03:12:00-03:00`)]);
      await c.noPrazo(B.id, -83, 7);
      await c.noPrazo(C.id, -100, -10);
      await b.q(`update colaborador set status = 'bloqueado' where id = $1`, [semAcesso.colaboradorId]);
      await c.naTela('desligar', u, { params: { id: F.id } });

      const q = await c.naTela('quadro', u);
      expect(q.ligacoes.map((l: any) => [l.id, l.situacao])).toEqual([[A.id, 'parada'], [B.id, 'vencendo'], [D.id, 'ligada'], [C.id, 'vencida'], [E.id, 'sem_acesso']]);
      const [a, , d] = q.ligacoes;
      expect(a).toMatchObject({
        ia: 'chatgpt', eu: true, onde: 'As duas lojas', entrou: true, ligadaPor: { eu: true }, limiteHora: 60, parou: { dia: somarDias(hoje, -1), hora: '03:12', por: 'limite', consultas: 61, limite: 60 },
        semana: { consultas: 2, recusadas: 1, ultima: { dia: hojeISO() } },
      });
      expect(d).toMatchObject({ ia: 'claude', eu: false, dono: 'Marina Teste', onde: `Só a ${casa.lojas[1].nome}`, entrou: false, parou: null, semana: { consultas: 0, recusadas: 0, ultima: null } });
      expect(q).toMatchObject({ presidente: true, hoje, ajuste: { valeDias: 90, limiteHora: 60, venda99: false, versao: 0 }, pedidos: [] });
      expect(q.pessoas.map((p: any) => [p.nome, p.eu, p.onde, p.assuntos]).sort()).toEqual([[u.nome, true, 'As duas lojas', ['vendas', 'pedidos', 'estoque', 'contas']], ['Marina Teste', false, `Só a ${casa.lojas[1].nome}`, expect.arrayContaining(['pedidos'])]].sort());
      expect(q.pin).toMatchObject({ tipo: expect.anything() });
      // Outra empresa não vê nada disto.
      const outra = await casaComPin(b, 1);
      expect((await c.naTela('quadro', outra.presidente)).ligacoes).toEqual([]);

      // A volta do dia fecha a de quem não entra mais, e conta uma vez.
      expect(await b.peca(IaDoDonoRotina).volta(casa.tenantId)).toEqual({ consultas: 0, fechadas: 1 });
      expect(await b.peca(IaDoDonoRotina).volta(casa.tenantId)).toEqual({ consultas: 0, fechadas: 0 });
      expect(await c.linha(E.id)).toMatchObject({ desligada_porque: 'acesso' });
      // Ela continua na lista, dizendo por quê, até a pessoa tirar.
      expect((await c.naTela('quadro', u)).ligacoes.map((l: any) => l.id)).toContain(E.id);
      await c.naTela('desligar', u, { params: { id: E.id } });
      expect((await c.naTela('quadro', u)).ligacoes.map((l: any) => l.id)).not.toContain(E.id);
    });

    it('"O que ela leu": o filtro, a busca e a página são do conjunto inteiro, e o que passou de 90 dias sai', async () => {
      const casa = await casaComPin(b), u = casa.presidente, gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id, permissoes: LE_PEDIDOS, nome: 'Marina Teste' });
      const A = await c.ligar(u), D = await c.ligar(u, { ia: 'chatgpt', dona: gerente, assuntos: ['pedidos'] });
      const por = (ligacao: string, n: number, dias: number, titulo: string, desfecho: string, o = '') => b.q(`
        insert into ia_dono_consulta (tenant_id, ligacao_id, assunto, titulo, desfecho, em ${o ? ', fora' : ''})
        select $1, $2, 'vendas', $3 || ' ' || i, $4, clock_timestamp() - make_interval(days => $5) - make_interval(secs => i) ${o} from generate_series(1, ${n}) i`, [casa.tenantId, ligacao, titulo, desfecho, dias]);
      await por(A.id, 35, 0, 'Vendas de ontem', 'ok');
      await por(A.id, 3, 1, 'Vendas com o iFood', 'parte', `, '{ifood}'`);
      await por(D.id, 4, 2, 'Pedidos da Terça', 'ok');
      await por(D.id, 1, 2, 'Consultas demais', 'parada');
      await por(D.id, 2, 20, 'Uma sem fim', 'lendo');
      await por(A.id, 5, 91, 'Velha', 'ok');
      const ler = (query: Record<string, unknown> = {}) => c.naTela('consultas', u, { query });

      const tudo = await ler();
      expect([tudo.total, tudo.itens.length, tudo.porPagina, tudo.contagem]).toEqual([50, 30, 30, { ok: 44, parte: 3, nao: 0, parada: 1, falhou: 2 }]);
      expect(tudo.semana).toEqual({ consultas: 42, paradas: 1, por: { ok: 39, parte: 3, nao: 0, parada: 1, falhou: 0 } });
      expect(tudo.itens[0]).toMatchObject({ ligacaoId: A.id, ia: 'claude', eu: true, naLista: true, loja: null, assunto: 'vendas', situacao: 'ok', saiu: [], fora: [], em: { dia: expect.any(String), hora: expect.any(String) } });
      const segunda = await ler({ pagina: '2' });
      expect([segunda.itens.length, new Set([...tudo.itens, ...segunda.itens].map((x: any) => x.id)).size]).toEqual([20, 50]);
      const parte = await ler({ situacao: 'parte' });
      expect([parte.total, parte.itens.map((x: any) => x.fora), parte.contagem.ok]).toEqual([3, [['ifood'], ['ifood'], ['ifood']], 44]);
      expect((await ler({ ligacao: D.id })).contagem).toEqual({ ok: 4, parte: 0, nao: 0, parada: 1, falhou: 2 });
      for (const [busca, total] of [['terca', 4], ['TERÇA', 4], ['marina', 7], ['chatgpt', 7], ['100%', 0], ['_', 0], ['  ', 50]] as const) expect([busca, (await ler({ busca })).total]).toEqual([busca, total]);
      expect((await ler({ ligacao: D.id })).itens[0]).toMatchObject({ dono: 'Marina Teste', eu: false, loja: casa.lojas[1].nome });
      expect(tudo.ligacoes.map((l: any) => l.id).sort()).toEqual([A.id, D.id].sort());
      for (const [q, codigo] of [[{ situacao: 'tudo' }, 'SITUACAO_INVALIDA'], [{ ligacao: '1' }, 'LIGACAO_INVALIDA'], [{ pagina: '0' }, 'PAGINA_INVALIDA'], [{ busca: 'a'.repeat(101) }, 'BUSCA_INVALIDA'], [{ empresa: '1' }, 'CAMPO_A_MAIS']] as const) {
        expect([codigo, ...(await recusou(() => ler(q as any)))]).toEqual([codigo, 400, codigo]);
      }
      expect(await recusou(() => c.naTela('consultas', gerente, { query: {} }))).toEqual([403, 'SO_PRESIDENTE']);
      const outra = await casaComPin(b, 1);
      expect((await c.naTela('consultas', outra.presidente, { query: { ligacao: A.id } })).total).toBe(0);

      expect((await b.peca(IaDoDonoRotina).volta(casa.tenantId)).consultas).toBe(5);
      expect((await ler()).total).toBe(45);
    });
  });
}
