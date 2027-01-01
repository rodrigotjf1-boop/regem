import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFuso, somarDias } from '../../../common/data';
import { PIN_ERRADOS_NO_DIA } from '../mister-pin-falado';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { CATALOGO, ondeVale } from './catalogo';
import { comPin, dar, FRASE_SECRETA, juntosNaVez, lojaPronta, naPorta, PIN, porForaDaGuarda, recusa, type Portas } from './semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Dar, mudar, renovar, fazer valer de novo e parar, pelas portas (AG12, SQ1). Roda por `autorizacoes-pg.spec.ts`.

export function provaDeAssinar(bancada: () => Bancada): void {
  describe('assinar e parar', () => {
    let b: Bancada;
    let p: Portas;
    const hoje = () => dataNoFuso(new Date());
    beforeAll(() => {
      b = bancada();
      p = naPorta(b);
    });

    async function casaPronta(lojas = 2): Promise<CasaDeTeste> {
      const casa = await b.novaCasa(lojas);
      for (let i = 0; i < lojas; i++) await lojaPronta(b, casa, i);
      await comPin(b, casa.presidente);
      return casa;
    }
    const gravadas = (casa: CasaDeTeste) => b.q('select * from mister_autorizacao where tenant_id = $1 order by assinada_em, id', [casa.tenantId]);
    const trilha = (casa: CasaDeTeste, acao: string) => b.q('select actor_id, unidade_id, detalhe, origem from audit_log where tenant_id = $1 and acao = $2 order by seq, created_at', [casa.tenantId, acao]);
    const pedido = (casa: CasaDeTeste, mais: Record<string, unknown> = {}) => ({ acao: 'nova', tipo: 'impressao', lojas: [casa.lojas[0].id], limite: 2, dias: 90, ...mais });
    const lerFrase = (u: AuthUser, c: ReturnType<typeof pedido>) => p.frase(u, { acao: c.acao, tipo: c.tipo, lojas: c.lojas.join(','), limite: String(c.limite), dias: String(c.dias) });

    it('o que o PIN assina é a frase que a tela mostrou: ela fica gravada como estava, com quem, até quando e a trilha', async () => {
      const casa = await casaPronta();
      const { presidente: u, lojas } = casa;
      const lida = await lerFrase(u, pedido(casa));
      const ate = somarDias(hoje(), 90);
      expect(lida).toMatchObject({ tipo: 'impressao', nome: 'Reiniciar a impressão parada', limite: 2, dias: 90, ate, pin: { tipo: 'aprovacao', frase: FRASE_SECRETA } });
      const [ano, mes, dia] = ate.split('-');
      expect(lida.frase).toBe(`Sempre que uma impressora ficar 2 minutos parada com via esperando, o Mister pode reiniciar a impressão dela. Até 2 por dia. Vale até ${dia}/${mes}/${ano}, ${ondeVale([lojas[0]])}.`);

      const id = randomUUID();
      const corpo = { id, ...pedido(casa), marca: lida.marca, pin: PIN };
      expect(await p.assinar(u, corpo)).toEqual({ id, ate, texto: `Valendo até ${dia}/${mes}/${ano}.` });
      const [g] = await gravadas(casa);
      expect(g).toMatchObject({ id, raiz_id: id, tipo: 'impressao', lojas: [lojas[0].id], limite: 2, por: 'dia', dias: 90, frase: lida.frase, fica: lida.fica, marca: lida.marca, porta: CATALOGO.impressao.versao, assinada_por: u.colaboradorId, fim: null });
      expect(JSON.stringify(await b.q('select * from audit_log where tenant_id = $1', [casa.tenantId]))).not.toContain(PIN);
      expect(await trilha(casa, 'mister_autorizacao_assinada')).toMatchObject([{ actor_id: u.colaboradorId, unidade_id: lojas[0].id, detalhe: { como: 'nova', frase: lida.frase, limite: 2, ate } }]);

      // O toque repetido, e a resposta que se perdeu no caminho: a mesma assinatura, uma vez só. Nem o PIN é pedido de novo.
      expect(await p.assinar(u, corpo)).toEqual({ id, ate, texto: `Valendo até ${dia}/${mes}/${ano}.` });
      const outra = await lerFrase(u, pedido(casa, { tipo: 'nota', limite: 5 }));
      expect(await recusa(() => p.assinar(u, { ...pedido(casa, { tipo: 'nota', limite: 5 }), id, marca: outra.marca, pin: PIN }))).toMatchObject({ status: 409, code: 'TENTATIVA_DIFERENTE' });
      expect(await gravadas(casa)).toHaveLength(1);
      expect(await trilha(casa, 'mister_autorizacao_assinada')).toHaveLength(1);
      // Já vale ali: outra igual não entra.
      expect(await recusa(() => lerFrase(u, pedido(casa)))).toMatchObject({ status: 409, code: 'JA_VALE', message: `"Reiniciar a impressão parada" já vale ${ondeVale([lojas[0]])}.` });
    });

    it('a frase que mudou entre a tela e o PIN não é assinada: volta a nova para a pessoa ler, e o PIN nem é conferido', async () => {
      const casa = await casaPronta();
      const u = casa.presidente;
      const lida = await lerFrase(u, pedido(casa));
      await b.q('update unidade set nome = $2 where id = $1', [casa.lojas[0].id, 'Loja do Porto']);
      const r = await recusa(() => p.assinar(u, { id: randomUUID(), ...pedido(casa), marca: lida.marca, pin: '000001' }));
      expect(r).toMatchObject({ status: 409, code: 'FRASE_MUDOU' });
      expect(r.details.frase).toMatch(/na Loja do Porto\.$/);
      expect(r.details.marca).not.toBe(lida.marca);
      // Outro limite, outra loja ou outro prazo com a impressão da frase de antes: a mesma recusa.
      const nova = await lerFrase(u, pedido(casa));
      for (const mais of [{ limite: 5 }, { dias: 30 }, { lojas: [casa.lojas[1].id] }, { lojas: casa.lojas.map((l) => l.id) }, { tipo: 'teste', limite: 3 }])
        expect(await recusa(() => p.assinar(u, { id: randomUUID(), ...pedido(casa, mais), marca: nova.marca, pin: PIN }))).toMatchObject({ status: 409, code: 'FRASE_MUDOU' });
      expect(await gravadas(casa)).toEqual([]);
      expect(await trilha(casa, 'mister_autorizacao_pin_errado')).toEqual([]);
    });

    it('o PIN errado conta no teto do dia da pessoa e não assina; no fim do teto, nem o certo assina', async () => {
      const casa = await casaPronta(1);
      const u = casa.presidente;
      const { marca } = await lerFrase(u, pedido(casa));
      const com = (pin: unknown) => recusa(() => p.assinar(u, { id: randomUUID(), ...pedido(casa), marca, pin }));
      expect(await com(undefined)).toMatchObject({ status: 400, code: 'FALTA_PIN' });
      expect(await com('12')).toMatchObject({ status: 400, code: 'PIN_FORMATO' });
      expect(await com('100001')).toMatchObject({ status: 403, code: 'PIN_ERRADO', details: { restam: PIN_ERRADOS_NO_DIA - 1 } });
      // Dez pedidos juntos não passam pelo décimo lugar.
      const juntos = await Promise.all(Array.from({ length: PIN_ERRADOS_NO_DIA + 2 }, () => com('100001')));
      expect(juntos.filter((r) => r.code === 'PIN_ERRADO')).toHaveLength(PIN_ERRADOS_NO_DIA - 2);
      expect(juntos.filter((r) => r.code === 'PIN_BLOQUEADO')).toHaveLength(1);
      expect(juntos.filter((r) => r.code === 'PIN_TRAVADO')).toHaveLength(3);
      expect(await com(PIN)).toMatchObject({ status: 403, code: 'PIN_TRAVADO' });
      expect(await gravadas(casa)).toEqual([]);
      const [{ n }] = await b.q(`select count(*)::int as n from audit_log where tenant_id = $1 and actor_id = $2 and acao like '%pin%'`, [casa.tenantId, u.colaboradorId]);
      expect(n).toBe(PIN_ERRADOS_NO_DIA);

      // Quem ainda não tem o PIN de aprovação lê a tela, e não assina.
      const outra = await b.novaCasa(1);
      await lojaPronta(b, outra);
      expect((await p.tela(outra.presidente)).semPin).toBe(true);
      const frase = await lerFrase(outra.presidente, pedido(outra));
      expect(frase.pin).toEqual({ tipo: 'criar', frase: null });
      expect(await recusa(() => p.assinar(outra.presidente, { id: randomUUID(), ...pedido(outra), marca: frase.marca, pin: PIN }))).toMatchObject({ status: 403, code: 'SEM_PIN' });
    });

    it('só o presidente dá; o corpo só aceita o que a tela manda, com os valores dela', async () => {
      const casa = await casaPronta(3);
      const u = casa.presidente;
      const gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const { marca } = await lerFrase(u, pedido(casa));
      const corpo = (mais: Record<string, unknown> = {}) => ({ id: randomUUID(), ...pedido(casa), marca, pin: PIN, ...mais });
      expect(await recusa(() => p.assinar(gerente, corpo()))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
      expect(await recusa(() => lerFrase(gerente, pedido(casa)))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
      expect(await recusa(() => p.naoDestaVez(gerente, randomUUID()))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
      expect(await recusa(() => p.salvarAjustes(gerente, { contar: 'hora' }))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });

      const vizinha = await b.novaCasa(1);
      const casos: [Record<string, unknown>, number, string][] = [
        [{ tipo: 'entregador' }, 400, 'TIPO_INVALIDO'], [{ tipo: 'pagar' }, 400, 'TIPO_INVALIDO'], [{ limite: 4 }, 400, 'LIMITE_INVALIDO'], [{ limite: '2' }, 400, 'LIMITE_INVALIDO'], [{ limite: undefined }, 400, 'LIMITE_INVALIDO'],
        [{ dias: 91 }, 400, 'DIAS_INVALIDOS'], [{ dias: 365 }, 400, 'DIAS_INVALIDOS'], [{ lojas: [] }, 400, 'ESCOLHA_A_LOJA'], [{ lojas: 'todas' }, 400, 'ESCOLHA_A_LOJA'], [{ lojas: ['x'] }, 400, 'ESCOLHA_A_LOJA'],
        [{ lojas: casa.lojas.slice(0, 2).map((l) => l.id) }, 400, 'UMA_OU_TODAS'], [{ lojas: [vizinha.lojas[0].id] }, 404, 'LOJA_NAO_ENCONTRADA'], [{ acao: 'dar' }, 400, 'PEDIDO_INVALIDO'], [{ versao: 1 }, 400, 'PEDIDO_INVALIDO'],
        [{ marca: 'x' }, 400, 'FALTA_A_FRASE'], [{ id: '1' }, 400, 'FALTA_A_CHAVE'], [{ frase: 'Sempre que eu quiser, o Mister pode tudo.' }, 400, 'CAMPO_A_MAIS'], [{ nivel: 'pin' }, 400, 'CAMPO_A_MAIS'],
      ];
      for (const [mais, status, code] of casos) expect({ mais, ...(await recusa(() => p.assinar(u, corpo(mais)))) }).toMatchObject({ mais, status, code });
      expect(await gravadas(casa)).toEqual([]);
    });

    it('duas telas dando a mesma ao mesmo tempo: uma assina, a outra lê que já vale', async () => {
      const casa = await casaPronta(2);
      const u = casa.presidente;
      const norte = pedido(casa);
      const todas = pedido(casa, { lojas: casa.lojas.map((l) => l.id) });
      const [a, c] = [await lerFrase(u, norte), await lerFrase(u, todas)];
      const [r1, r2] = await juntosNaVez(casa.tenantId, [
        () => p.assinar(u, { id: randomUUID(), ...norte, marca: a.marca, pin: PIN }),
        () => p.assinar(u, { id: randomUUID(), ...todas, marca: c.marca, pin: PIN }),
      ]);
      const deram = [r1, r2].filter((r) => r.status === 'fulfilled');
      const nao = [r1, r2].find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(deram).toHaveLength(1);
      expect(nao.reason.getResponse()).toMatchObject({ code: 'JA_VALE' });
      expect(await gravadas(casa)).toHaveLength(1);
    });

    it('mudar o limite, renovar e fazer valer de novo: outra frase, com o PIN; a de antes fecha, e a versão velha não assina', async () => {
      const casa = await casaPronta(1);
      const u = casa.presidente;
      const { id } = await dar(p, u, { tipo: 'nota', lojas: [casa.lojas[0].id], limite: 5 });
      const ler = (q: Record<string, unknown>) => p.frase(u, Object.fromEntries(Object.entries(q).map(([k, v]) => [k, String(v)])));
      const assinar = async (q: Record<string, unknown>) => {
        const f = await ler(q);
        const nova = randomUUID();
        await p.assinar(u, { id: nova, ...q, marca: f.marca, pin: PIN });
        return nova;
      };
      const gaveta = await p.gaveta(u, id);
      expect(gaveta.pode).toMatchObject({ mudar: true, renovar: false, voltar: false, parar: 'Parar' });
      expect(await recusa(() => ler({ acao: 'voltar', autorizacaoId: id, versao: gaveta.versao }))).toMatchObject({ status: 409, code: 'MUDOU' });
      expect(await recusa(() => ler({ acao: 'mudar', autorizacaoId: id, versao: gaveta.versao, limite: 7 }))).toMatchObject({ code: 'LIMITE_INVALIDO' });

      const mudada = await assinar({ acao: 'mudar', autorizacaoId: id, versao: gaveta.versao, limite: 20 });
      // Quem estava com a gaveta da antiga aberta: ela já deu lugar.
      expect(await recusa(() => ler({ acao: 'mudar', autorizacaoId: id, versao: gaveta.versao, limite: 10 }))).toMatchObject({ status: 409, code: 'MUDOU' });
      expect(await gravadas(casa)).toMatchObject([{ id, fim: 'mudou', fim_por: u.colaboradorId }, { id: mudada, raiz_id: id, limite: 20, fim: null }]);
      expect((await p.tela(u)).lista.map((l: any) => [l.id, l.limite])).toEqual([[mudada, 'Até 20 por dia']]);

      // Sete dias antes, ela pede a renovação; a renovada conta do dia de hoje.
      expect(await b.q('update mister_autorizacao set limite = 99 where id = $1', [mudada]).then(() => null, (x) => x.code)).toBe('23514');
      await porForaDaGuarda(b, `de = de - 85, ate = ate - 85 where id = '${mudada}'`);
      const tela = await p.tela(u);
      expect(tela.pede).toMatchObject([{ qual: 'acaba', autorizacaoId: mudada, acao: { texto: 'Renovar', faz: 'renovar' } }]);
      const renovada = await assinar({ acao: 'renovar', autorizacaoId: mudada, versao: (await p.gaveta(u, mudada)).versao });
      expect((await gravadas(casa))[2]).toMatchObject({ id: renovada, raiz_id: id, limite: 20, dias: 90, fim: null });
      expect((await p.tela(u)).pede).toEqual([]);

      await p.parar(u, renovada, { motivo: 'O técnico está mexendo na rede hoje' });
      const parada = await p.gaveta(u, renovada);
      expect(parada.topo).toMatchObject({ titulo: 'Parada', texto: expect.stringMatching(/^Você parou hoje, às \d\d:\d\d\. O motivo: "O técnico está mexendo na rede hoje"$/) });
      expect(parada.pode).toMatchObject({ voltar: true, parar: null, mudar: false });
      const deVolta = await assinar({ acao: 'voltar', autorizacaoId: renovada, versao: parada.versao, limite: 5 });
      expect((await p.tela(u)).lista.map((l: any) => [l.id, l.situacao, l.limite])).toEqual([[deVolta, 'valendo', 'Até 5 por dia']]);
      expect((await trilha(casa, 'mister_autorizacao_assinada')).map((t) => t.detalhe.como)).toEqual(['nova', 'mudar', 'renovar', 'voltar']);
    });

    it('parar é sem o PIN: o gerente tira a loja dele da frase, e a outra loja continua', async () => {
      const casa = await casaPronta(2);
      const [centro, norte] = casa.lojas;
      const u = casa.presidente;
      const doCentro = await b.pessoa(casa, 'gerente', { loja: centro.id });
      const doNorte = await b.pessoa(casa, 'gerente', { loja: norte.id });
      const { id } = await dar(p, u, { tipo: 'impressao', lojas: [centro.id, norte.id], limite: 2 });
      const soCentro = await dar(p, u, { tipo: 'nota', lojas: [centro.id], limite: 5 });

      expect((await p.tela(doNorte)).lista).toMatchObject([{ id, onde: norte.nome, limite: 'Até 2 por dia, somando as duas lojas', situacao: 'valendo' }]);
      expect((await p.gaveta(doNorte, id)).pode).toMatchObject({ parar: `Parar ${ondeVale([norte])}`, continuaEm: `N${ondeVale([centro]).slice(1)}`, mudar: false, renovar: false, desta: false });
      expect(await p.parar(doNorte, id, { motivo: 'A impressora vai para o conserto' })).toEqual({ parou: [id], texto: 'Parada. Daqui para a frente, ele pergunta.' });
      expect(await gravadas(casa)).toMatchObject([{ id, fim: null, versao: 2 }, { id: soCentro.id, fim: null }]);
      expect((await p.tela(doNorte)).lista).toMatchObject([{ id, situacao: 'parada' }]);
      expect((await p.tela(doCentro)).lista).toMatchObject([{ id, situacao: 'valendo' }, { id: soCentro.id }]);
      expect((await p.gaveta(u, id)).parouEm).toBe(`Parada ${ondeVale([norte])}. Nas outras, continua valendo.`);
      expect(await trilha(casa, 'mister_autorizacao_parada')).toMatchObject([{ actor_id: doNorte.colaboradorId, unidade_id: norte.id, detalhe: { inteira: false, motivo: 'A impressora vai para o conserto' } }]);

      // De novo: nada muda, e nada quebra.
      expect(await p.parar(doNorte, id)).toEqual({ parou: [], texto: 'Nada estava valendo. Ele já pergunta toda vez.' });
      // A do Centro, para quem é do Norte, não existe: nem ver, nem parar, nem saber.
      const naoExiste = await recusa(() => p.gaveta(doNorte, randomUUID()));
      expect(naoExiste).toMatchObject({ status: 404, code: 'NAO_ENCONTRADA' });
      expect(await recusa(() => p.gaveta(doNorte, soCentro.id))).toEqual(naoExiste);
      expect(await recusa(() => p.parar(doNorte, soCentro.id))).toEqual(naoExiste);

      // A última loja sai: a autorização inteira acaba. O presidente para todas de uma vez.
      await p.parar(doCentro, id);
      expect((await gravadas(casa))[0]).toMatchObject({ id, fim: 'parou', fim_por: doCentro.colaboradorId });
      expect(await p.pararTodas(u)).toEqual({ parou: [soCentro.id], texto: 'Parada. Daqui para a frente, ele pergunta.' });
      expect((await p.tela(u)).parar).toBeNull();

      // Com o ajuste, só o presidente para.
      await p.salvarAjustes(u, { gerentePara: false });
      const outra = await dar(p, u, { tipo: 'teste', lojas: [norte.id], limite: 1 });
      expect((await p.gaveta(doNorte, outra.id)).pode.parar).toBeNull();
      expect(await recusa(() => p.parar(doNorte, outra.id))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE_PARA' });
    });

    it('a de outra empresa não aparece, não para e não se deixa descobrir', async () => {
      const [casa, vizinha] = [await casaPronta(1), await casaPronta(1)];
      const { id } = await dar(p, casa.presidente, { tipo: 'impressao', lojas: [casa.lojas[0].id], limite: 2 });
      const intruso = vizinha.presidente;
      const naoExiste = await recusa(() => p.gaveta(intruso, randomUUID()));
      expect(await recusa(() => p.gaveta(intruso, id))).toEqual(naoExiste);
      expect(await recusa(() => p.parar(intruso, id))).toEqual(naoExiste);
      expect(await recusa(() => p.naoDestaVez(intruso, id))).toEqual(naoExiste);
      expect(await recusa(() => p.frase(intruso, { acao: 'mudar', autorizacaoId: id, versao: '1', limite: '3' }))).toEqual(naoExiste);
      expect((await p.tela(intruso)).lista).toEqual([]);
      expect((await p.pararTodas(intruso)).parou).toEqual([]);
      // O id de uma assinatura da vizinha não diz nada a quem tenta usá-lo.
      const frase = await lerFrase(intruso, pedido(vizinha));
      expect(await recusa(() => p.assinar(intruso, { id, ...pedido(vizinha), marca: frase.marca, pin: PIN }))).toMatchObject({ status: 409, code: 'TENTATIVA_DIFERENTE' });
      expect(await gravadas(casa)).toMatchObject([{ id, fim: null, versao: 1 }]);
      expect(await gravadas(vizinha)).toEqual([]);
    });

    it('o gerente pede, o presidente vê e responde; "agora não" cala a oferta até o dia marcado', async () => {
      const casa = await casaPronta(2);
      const u = casa.presidente;
      const gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id, nome: 'Paulo Reis' });
      const antes = await p.tela(gerente);
      expect(antes.pedir.map((x: any) => x.tipo)).not.toContain('plano');
      expect(antes.pedir.find((x: any) => x.tipo === 'impressao')).toMatchObject({ lojas: [{ id: casa.lojas[1].id }] });
      expect(await recusa(() => p.pedir(gerente, { tipo: 'plano' }))).toMatchObject({ status: 400, code: 'TIPO_INVALIDO' });
      expect(await recusa(() => p.pedir(gerente, { tipo: 'impressao', loja: casa.lojas[0].id }))).toMatchObject({ status: 400, code: 'LOJA_DESCONHECIDA' });
      expect(await recusa(() => p.pedir(u, { tipo: 'impressao', loja: casa.lojas[0].id }))).toMatchObject({ status: 400, code: 'PRESIDENTE_ASSINA' });
      await p.pedir(gerente, { tipo: 'impressao', porque: 'Ela para toda sexta' });
      await p.pedir(gerente, { tipo: 'impressao', porque: 'Ela para toda sexta à noite' });
      expect((await p.tela(gerente)).pede).toMatchObject([{ qual: 'pedido', texto: 'Você pediu hoje', selo: { dito: 'Com o presidente' }, acao: null }]);
      expect((await p.tela(u)).pede).toMatchObject([{ qual: 'pedido', texto: 'Paulo Reis pediu hoje. "Ela para toda sexta à noite"', acao: { faz: 'pedido' }, loja: { id: casa.lojas[1].id } }]);
      expect(await p.agoraNao(u, { de: 'gerente', tipo: 'impressao', loja: casa.lojas[1].id, quando: 'depois' })).toEqual({ texto: 'Guardado. Ele continua perguntando ao gerente.' });
      expect((await p.tela(u)).pede).toEqual([]);
      // Pediu de novo, e agora o presidente assina: o pedido fica respondido.
      await p.pedir(gerente, { tipo: 'impressao' });
      await dar(p, u, { tipo: 'impressao', lojas: [casa.lojas[1].id], limite: 3 });
      expect((await p.tela(u)).pede).toEqual([]);
      expect(await recusa(() => p.pedir(gerente, { tipo: 'impressao' }))).toMatchObject({ status: 409, code: 'JA_VALE' });
    });

    it('a oferta nasce de seis "sim" seguidos, e some com o "agora não" ou com uma falha no meio', async () => {
      const casa = await casaPronta(1);
      const u = casa.presidente;
      const loja = casa.lojas[0].id;
      const respondeu = async (situacao: string, minutos: number) => {
        const nota = await b.inserir('nota_fiscal', { tenant_id: casa.tenantId, unidade_id: loja, serie: 1, numero: 700 + minutos, status: 'autorizada' });
        const quando = new Date(Date.now() - minutos * 60_000);
        await b.inserir('mister_proposta', {
          tenant_id: casa.tenantId, unidade_id: loja, aviso_id: randomUUID(), procedimento: 'consultar_nota', parametros: JSON.stringify({ notaId: nota.id }), nivel: 'botao', situacao,
          autorizada_por: u.colaboradorId, respondida_em: quando, vence_em: quando, concluida_em: quando,
        });
      };
      for (const m of [100, 90, 80, 70, 60]) await respondeu('feita', m);
      expect((await p.tela(u)).pede).toEqual([]);
      await respondeu('feita', 50);
      const [oferta] = (await p.tela(u)).pede;
      expect(oferta).toMatchObject({ qual: 'oferta', tipo: 'nota', texto: 'Você aprovou 6 vezes seguidas. Quer que ele faça sozinho?', acao: { faz: 'oferta' } });
      expect(oferta.respostas).toHaveLength(6);
      expect(oferta.respostas[0].oQue).toBe('Nota 750');
      await p.agoraNao(u, { de: 'mister', tipo: 'nota', loja, quando: 'depois' });
      expect((await p.tela(u)).pede).toEqual([]);
      await b.q('update mister_autorizacao_oferta set volta_em = $2 where tenant_id = $1', [casa.tenantId, hoje()]);
      expect((await p.tela(u)).pede).toHaveLength(1);
      await respondeu('nao_deu', 40);
      expect((await p.tela(u)).pede).toEqual([]);
    });

    it('sem a chave, as portas respondem que não existem, e sem tocar no banco', async () => {
      const casa = await casaPronta(1);
      const u = casa.presidente;
      const { id } = await dar(p, u, { tipo: 'impressao', lojas: [casa.lojas[0].id], limite: 2 });
      process.env.MISTER_AUTORIZACOES = '';
      try {
        const { consultas } = await b.contar(async () => {
          const portas: (() => Promise<unknown>)[] = [
            () => p.tela(u), () => p.dar(u), () => p.frase(u, {}), () => p.gaveta(u, id), () => p.ajustes(u), () => p.salvarAjustes(u, { contar: 'hora' }), () => p.assinar(u, {}), () => p.parar(u, id), () => p.pararTodas(u),
            () => p.pedir(u, {}), () => p.agoraNao(u, {}), () => p.naoEra(u, randomUUID(), {}), () => p.naoDestaVez(u, id),
          ];
          for (const porta of portas) expect(await recusa(porta)).toEqual({ status: 404, code: 'NAO_EXISTE', message: 'Não encontrado.' });
        });
        expect(consultas).toBe(0);
      } finally {
        process.env.MISTER_AUTORIZACOES = '1';
      }
    });

    it('os ajustes: os de fábrica, só o que mudou grava, e um valor fora da tela não entra', async () => {
      const casa = await casaPronta(1);
      const u = casa.presidente;
      const gerente = await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id });
      const deFabrica = { oferecer: true, oferecerVezes: 6, agoraNao: 30, avisarAntes: 1, contar: 'resumo', gerentePara: true, diasNova: 90 };
      expect(await p.ajustes(gerente)).toEqual({ valores: deFabrica, deFabrica, podeMudar: false });
      expect((await p.salvarAjustes(u, { diasNova: 60 })).valores).toEqual({ ...deFabrica, diasNova: 60 });
      expect((await p.salvarAjustes(u, { contar: 'os_dois' })).valores).toEqual({ ...deFabrica, diasNova: 60, contar: 'os_dois' });
      expect((await p.dar(u)).opcoes.find((o: any) => o.tipo === 'nota')).toMatchObject({ deInicio: { dias: 60 } });
      for (const ruim of [{ diasNova: 365 }, { oferecer: 'sim' }, { gerentePara: 0 }]) expect(await recusa(() => p.salvarAjustes(u, ruim))).toMatchObject({ status: 400, code: 'VALOR_INVALIDO' });
      expect(await recusa(() => p.salvarAjustes(u, {}))).toMatchObject({ status: 400, code: 'PEDIDO_INVALIDO' });
      expect(await recusa(() => p.salvarAjustes(u, { limite: 1 }))).toMatchObject({ status: 400, code: 'CAMPO_A_MAIS' });
      expect((await trilha(casa, 'mister_autorizacao_ajustes')).map((t) => t.detalhe)).toEqual([{ de: { diasNova: 90 }, para: { diasNova: 60 } }, { de: { contar: 'resumo' }, para: { contar: 'os_dois' } }]);
    });
  });
}
