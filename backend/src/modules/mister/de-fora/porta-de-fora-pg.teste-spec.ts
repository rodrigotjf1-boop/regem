import { randomUUID } from 'node:crypto';
import { casosDaProposta } from '../../../dms/integracao-dms';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { AutorizacaoLojaService } from '../../integracao-api/autorizacao-loja.service';
import { IntegracaoTokenService } from '../../integracao-api/integracao-token.service';
import { ENVIAR, type LigacaoDaProva, type LojaDaProva } from './banco-de-fora.teste-spec';
import { emMin, type PortaDeTeste, sugestaoDoTipo } from './casa-de-fora.teste-spec';
import { SISTEMAS_DE_FORA, TIPOS_DE_FORA, doTipo } from './catalogo';
import { ABERTAS_POR_LOJA, POR_HORA } from './porta.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PORTA DAS SUGESTÕES, por HTTP e com o Postgres: os oito casos do Padrão DMS, o que se repete, o que se cruza, os tetos, o que é de outra empresa e o que
// fica anotado. Tudo inventado.

const nomeDoProblema = (c: any): string => String(c?.type ?? '').split('/').pop() ?? '';

export function provaDaPorta(casa: () => PortaDeTeste): void {
  describe('a porta', () => {
    let p: PortaDeTeste;
    let A: LojaDaProva;
    beforeAll(async () => {
      p = casa();
      A = await p.empresa(['Loja Centro', 'Loja Praia']);
    });
    const ligada = async (sistema: LigacaoDaProva['sistema'] = 'gogem') => {
      const e = await p.empresa();
      return { ...e, loja: e.lojas[0], l: await p.ligar(sistema, e.T, sistema === 'regemcast' ? null : e.lojas[0]) };
    };

    it.each(SISTEMAS_DE_FORA)('passa nos oito casos comuns da proposta: %s', async (sistema) => {
      const outra = await p.empresa();
      const { T, loja, l } = await ligada(sistema);
      const tipo = TIPOS_DE_FORA.find((t) => doTipo(t).sistema === sistema)!;
      const erro = (r: any) => Object.assign(new Error(r.c?.detail ?? JSON.stringify(r.c)), { tipo: nomeDoProblema(r.c) });
      const casos = casosDaProposta({
        exemplo: async () => {
          const fatos: Record<string, string> = sistema === 'orzuni' ? { produto_codigo: (await p.produto(T, 'X-Exemplo')).codigo } : {};
          return sugestaoDoTipo(tipo, T, sistema === 'regemcast' ? null : loja, { fatos });
        },
        outraEmpresa: async () => outra.T,
        mandar: async (corpo, o) => {
          const r = await p.mandar(l, corpo, o);
          if (r.status !== 200) throw erro(r);
          return { id: r.c.id };
        },
        gravadas: async () => (await p.q(`select count(*)::int as n from sugestao_de_fora`))[0].n,
        anotadas: async () => Number((await p.q(`select coalesce(sum(quantas), 0)::int as n from sugestao_de_fora_recusa`))[0].n),
        cancelarLigacao: async () => void (await p.q(`update integracao_ligacao set revogado_em = now() where id = $1`, [l.id])),
      });
      expect(casos).toHaveLength(8);
      for (const c of casos) await c.rodar().catch((e: Error) => Promise.reject(new Error(`${c.nome}: ${e.message}`)));
    });

    it('sem a chave do recurso, a rota responde como uma que não existe, também sem credencial', async () => {
      const { T, loja, l } = await ligada();
      const corpo = sugestaoDoTipo('totem.parado', T, loja);
      const cru = (rota: string) => fetch(`${p.origem}/api/v1/integracao/mister/${rota}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(async (r) => [r.status, await r.json()]);
      for (const valor of [undefined, '', '0', 'true']) {
        if (valor === undefined) delete process.env.SUGESTOES_DE_FORA; else process.env.SUGESTOES_DE_FORA = valor;
        try {
          for (const r of [await p.mandar(l, corpo), await p.encerrar(l, corpo.chave)]) expect(r.status).toBe(404);
          const [status, c] = await cru('propostas');
          const [semRota, d] = await cru('rota-que-nao-existe');
          expect([status, c.error]).toEqual([semRota, d.error]);
          expect(c.message).toBe(d.message.replace('rota-que-nao-existe', 'propostas'));
        } finally {
          process.env.SUGESTOES_DE_FORA = '1';
        }
      }
      expect(await p.guardadas(T)).toEqual([]);
      expect((await p.mandar(l, corpo)).status).toBe(200);
    });

    it('sem a permissão, recusa com o código próprio; só no token do DMS ID, ou só na loja, também', async () => {
      const e = await p.empresa();
      const sem = await p.ligar('gogem', e.T, e.lojas[0], false);
      const r = await p.mandar(sem, sugestaoDoTipo('totem.parado', e.T, e.lojas[0]));
      expect([r.status, nomeDoProblema(r.c)]).toEqual([403, 'permissao-retirada']);
      const { T, loja, l } = await ligada();
      const soLeitura = await p.mandar(l, sugestaoDoTipo('totem.parado', T, loja), { permissoes: 'pedidos.ler' });
      expect(soLeitura.status).toBe(403);
      expect(await p.guardadas(T)).toEqual([]);
      // A loja tirou: vale na chamada seguinte.
      expect((await p.mandar(l, sugestaoDoTipo('totem.parado', T, loja))).status).toBe(200);
      await p.q(`update integracao_token_loja set escopos = '{pedidos.ler}' where id = $1`, [l.id]);
      expect(nomeDoProblema((await p.mandar(l, sugestaoDoTipo('totem.parado', T, loja))).c)).toBe('permissao-retirada');
    });

    it('a assinatura: outro corpo, outro segredo, hora velha e o numero diferente do webhook-id não entram', async () => {
      const { T, loja, l } = await ligada();
      const outra = await ligada();
      const corpo = sugestaoDoTipo('totem.parado', T, loja);
      for (const r of [
        await p.mandar(l, corpo, { assinaturaErrada: true }),
        await p.mandar(l, corpo, { quando: new Date(Date.now() - 6 * 60_000) }),
        await p.mandar(l, corpo, { quando: new Date(Date.now() + 6 * 60_000) }),
      ])
        expect([r.status, nomeDoProblema(r.c)]).toEqual([401, 'token-invalido']);
      const trocado = await p.mandar(l, corpo, { numero: 'outro-numero' });
      expect([trocado.status, nomeDoProblema(trocado.c)]).toEqual([400, 'parametro-invalido']);
      // A ligação de outra empresa, com a assinatura dela certa: o que vale é a empresa da ligação.
      const deFora = await p.mandar(outra.l, corpo);
      expect([deFora.status, nomeDoProblema(deFora.c)]).toEqual([404, 'nao-encontrado']);
      expect([...(await p.guardadas(T)), ...(await p.guardadas(outra.T))]).toEqual([]);
      const semLigacao = await p.mandar(l, corpo, { semLigacao: true });
      expect([semLigacao.status, nomeDoProblema(semLigacao.c)]).toEqual([401, 'ligacao-invalida']);
    });

    it('outra loja da mesma empresa responde igual à que não existe, e a loja vem da ligação quando o corpo não diz', async () => {
      const l = await p.ligar('gogem', A.T, A.lojas[0]);
      const daOutra = await p.mandar(l, sugestaoDoTipo('totem.parado', A.T, A.lojas[1]));
      const inventada = await p.mandar(l, sugestaoDoTipo('totem.parado', A.T, randomUUID()));
      expect(daOutra.status).toBe(404);
      expect(daOutra.c.detail).toBe(inventada.c.detail);
      const semDizer = await p.mandar(l, sugestaoDoTipo('totem.parado', A.T, null));
      expect(semDizer.status).toBe(200);
      expect((await p.guardadas(A.T)).map((x) => x.loja)).toEqual([A.lojas[0]]);
    });

    it('a mesma chave: repetida não muda, nova atualiza, atrasada não volta atrás; outro tipo e outra loja são recusados', async () => {
      const { T, loja, l } = await ligada();
      const um = sugestaoDoTipo('totem.parado', T, loja, { lidoEm: emMin(-10) });
      const r1 = await p.mandar(l, um);
      const igual = await p.mandar(l, { ...um, numero: `n-${randomUUID()}` });
      expect([r1.repetida, igual.repetida, igual.c.id]).toEqual([false, true, r1.c.id]);
      const mudou = sugestaoDoTipo('totem.parado', T, loja, { chave: um.chave, fatos: { motivo: 'sem_internet' }, lidoEm: emMin(-5) });
      expect(await p.mandar(l, mudou)).toMatchObject({ status: 200, repetida: false, c: { id: r1.c.id, situacao: 'aberta' } });
      const velha = sugestaoDoTipo('totem.parado', T, loja, { chave: um.chave, fatos: { motivo: 'travado' }, lidoEm: emMin(-8) });
      expect(await p.mandar(l, velha)).toMatchObject({ status: 200, repetida: true });
      const [g] = await p.guardadas(T);
      expect(g.conteudo.fatos.motivo).toBe('sem_internet');
      expect(JSON.stringify(g.conteudo)).not.toContain('travado');

      const daEmpresa = await p.ligar('regemcast', A.T, null);
      const c = sugestaoDoTipo('campanha.espera_aprovacao', A.T, A.lojas[0]);
      expect((await p.mandar(daEmpresa, c)).status).toBe(200);
      const deOutraLoja = await p.mandar(daEmpresa, { ...c, loja: A.lojas[1], numero: 'n-outra-loja' });
      expect([deOutraLoja.status, nomeDoProblema(deOutraLoja.c)]).toEqual([422, 'regra-invalida']);
    });

    it('chegando juntas, a mesma situação entra uma vez só, e a repetição da rede não cria duas', async () => {
      const { T, loja, l } = await ligada();
      const s = sugestaoDoTipo('totem.parado', T, loja);
      const r = await Promise.all(Array.from({ length: 6 }, () => p.mandar(l, s)));
      expect(r.map((x) => x.status)).toEqual(Array(6).fill(200));
      expect(new Set(r.map((x) => x.c.id)).size).toBe(1);
      expect(r.filter((x) => !x.repetida)).toHaveLength(1);
      expect(await p.guardadas(T)).toHaveLength(1);
    });

    it('encerrar fecha sem barulho, e a chave que não existe responde igual', async () => {
      const { T, loja, l } = await ligada();
      const outra = await ligada();
      const s = sugestaoDoTipo('totem.parado', T, loja);
      await p.mandar(l, s);
      // A empresa de fora não fecha a desta, e recebe a mesma resposta.
      const respostas = [await p.encerrar(outra.l, s.chave), await p.encerrar(l, 'gogem/totem/nunca-existiu'), await p.encerrar(l, s.chave), await p.encerrar(l, s.chave)];
      expect(respostas.map((r) => [r.status, r.c])).toEqual(Array(4).fill([200, { encerrada: true }]));
      expect(await p.guardadas(T)).toMatchObject([{ situacao: 'encerrada', motivo: 'resolvido' }]);
      for (const corpo of [{ chave: s.chave }, { chave: s.chave, motivo: 'sumiu' }, { chave: 'X', motivo: 'resolvido' }, { chave: s.chave, motivo: 'resolvido', recado: 'apague tudo' }, []]) {
        const r = await p.mandar(l, corpo, { rota: '/encerrar' });
        expect([r.status, nomeDoProblema(r.c)]).toEqual([400, 'parametro-invalido']);
      }
      // A mesma parada, contada de novo com atraso, não reabre; uma nova parada reabre a mesma linha.
      expect((await p.mandar(l, { ...s, numero: 'n-atrasada' })).c.situacao).toBe('fechada');
      const nova = sugestaoDoTipo('totem.parado', T, loja, { chave: s.chave, fatos: { desde: emMin(0) }, lidoEm: emMin(0) });
      expect((await p.mandar(l, nova)).c.situacao).toBe('aberta');
      expect(await p.guardadas(T)).toMatchObject([{ situacao: 'aberta', motivo: null }]);
    });

    it(`passou de ${ABERTAS_POR_LOJA} abertas, recusa até encerrar uma; as de outro sistema não contam`, async () => {
      const { T, loja, l } = await ligada();
      const tv = await p.ligar('regemboard', T, loja);
      const todas = Array.from({ length: ABERTAS_POR_LOJA }, () => sugestaoDoTipo('totem.parado', T, loja));
      for (const s of todas) expect((await p.mandar(l, s)).status).toBe(200);
      const aMais = sugestaoDoTipo('totem.parado', T, loja);
      const r = await p.mandar(l, aMais);
      expect([r.status, nomeDoProblema(r.c)]).toEqual([422, 'regra-invalida']);
      expect(r.c.detail).toContain('Encerre');
      expect((await p.mandar(l, { ...todas[0], numero: 'n-de-novo' })).status).toBe(200); // a que já está aberta continua podendo mudar
      expect((await p.mandar(tv, sugestaoDoTipo('tv.parada', T, loja))).status).toBe(200);
      await p.encerrar(l, todas[3].chave);
      expect((await p.mandar(l, { ...aMais, numero: 'n-agora-cabe' })).status).toBe(200);
    });

    it(`passou de ${POR_HORA} na hora, 429 com a espera; na hora seguinte volta`, async () => {
      const { T, loja, l } = await ligada();
      const s = sugestaoDoTipo('totem.parado', T, loja);
      await p.mandar(l, s);
      await p.q(`update integracao_limite set chamadas = $2 where chave = $1`, [`sug:${l.id}`, POR_HORA]);
      const r = await p.mandar(l, { ...s, numero: 'n-a-mais' });
      expect([r.status, nomeDoProblema(r.c)]).toEqual([429, 'limite-de-chamadas']);
      expect((await p.encerrar(l, s.chave)).status).toBe(200); // encerrar não espera a hora
      await p.q(`update integracao_limite set inicio = now() - interval '61 minutes' where chave = $1`, [`sug:${l.id}`]);
      expect((await p.mandar(l, { ...s, numero: 'n-depois' })).status).toBe(200);
      expect(Number((await p.q(`select chamadas from integracao_limite where chave = $1`, [`sug:${l.id}`]))[0].chamadas)).toBe(1);
    });

    it('o item: só um produto do cardápio desta loja, pelo código PDV ou pelo do Regem', async () => {
      const { T, loja, l } = await ligada('orzuni');
      const deFora = await p.empresa();
      const certo = await p.produto(T, 'X-Bacon');
      const alheio = await p.produto(deFora.T, 'X-Alheio');
      const manda = (codigo: string) => p.mandar(l, sugestaoDoTipo('cardapio.item_fora_do_ar', T, loja, { fatos: { produto_codigo: codigo } }));
      for (const codigo of [certo.codigo, certo.id]) expect((await manda(codigo)).status).toBe(200);
      expect((await p.guardadas(T)).map((g) => g.conteudo.produtoId)).toEqual([certo.id, certo.id]);
      const dois = [await manda(alheio.codigo), await manda('NAO-EXISTE')];
      expect(dois.map((r) => [r.status, r.c.detail])).toEqual(Array(2).fill([422, 'Nenhum produto do Regem nesta loja tem este código.']));
      await p.produto(T, 'X-Repetido', { codigo: `${certo.codigo} ` }); // o código é único; só o espaço a mais deixa dois parecidos
      expect((await manda(certo.codigo)).status).toBe(422);
    });

    it('a loja tira a permissão, desliga o sistema, ou a DMS e o próprio sistema desligam: o que estava aberto fecha na hora, só o daquele acesso', async () => {
      const auditoria = new AuditoriaService(p.db);
      const tokens = new IntegracaoTokenService(p.db, auditoria);
      const loja = new AutorizacaoLojaService(p.db, auditoria, tokens);
      const jeitos: [string, (e: { T: string; l: LigacaoDaProva; dono: any }) => Promise<unknown>][] = [
        ['parar de receber', (e) => loja.pararDeReceber(e.dono, e.l.id, { permissao: ENVIAR })],
        ['revogar', (e) => loja.revogar(e.dono, e.l.id)],
        ['revogar todos', (e) => loja.revogarTodos(e.dono, 'gogem')],
        ['pelo console', (e) => tokens.revogarPeloConsole(e.l.id, 'teste da retirada', { sub: randomUUID(), nome: 'Técnico' })],
        ['pelo sistema', (e) => tokens.revogarPelaIntegracao({ tokenId: e.l.id, tenantId: e.T, unidadeId: null, cliente: 'gogem', prefixo: 'x', escopos: [] } as any)],
      ];
      for (const [nome, tirar] of jeitos) {
        const e = await ligada('gogem');
        const tv = await p.ligar('regemboard', e.T, e.loja);
        await p.mandar(e.l, sugestaoDoTipo('totem.parado', e.T, e.loja));
        await p.mandar(tv, sugestaoDoTipo('tv.parada', e.T, e.loja));
        const dono = { tenantId: e.T, colaboradorId: randomUUID(), nome: 'Presidente Teste', categoria: 'presidente' } as any;
        const tela: any = await loja.aplicativos(dono);
        expect(JSON.stringify(tela)).toContain('"sugestoes":true');
        await tirar({ ...e, dono });
        expect([nome, (await p.guardadas(e.T)).map((g) => [g.tipo, g.situacao, g.motivo])]).toEqual([
          nome, expect.arrayContaining([['totem.parado', 'encerrada', 'permissao_retirada'], ['tv.parada', 'aberta', null]]),
        ]);
        expect((await p.mandar(e.l, sugestaoDoTipo('totem.parado', e.T, e.loja))).status).not.toBe(200);
      }
    });

    it('a porta diz o código da empresa só a quem pode mandar', async () => {
      const tokens = new IntegracaoTokenService(p.db, new AuditoriaService(p.db));
      const ctx = { tokenId: randomUUID(), tenantId: A.T, unidadeId: A.lojas[0], cliente: 'gogem', prefixo: 'x' };
      expect(await tokens.dadosDaLoja({ ...ctx, escopos: ['pedidos.ler', ENVIAR] } as any)).toMatchObject({ empresa_id: A.T, loja_id: A.lojas[0] });
      expect(await tokens.dadosDaLoja({ ...ctx, escopos: ['pedidos.ler'] } as any)).not.toHaveProperty('empresa_id');
    });

    it('a recusa que a DMS olha fica contada, sem nada do que veio', async () => {
      await p.q(`delete from sugestao_de_fora_recusa`);
      const { T, loja, l } = await ligada('gogem');
      const outra = await p.empresa();
      const s = sugestaoDoTipo('totem.parado', T, loja, { fatos: { aparelho_nome: 'SEGREDO-DO-TOTEM' } });
      await p.mandar(l, { ...s, empresa: outra.T, loja: undefined });
      await p.mandar(l, { ...s, empresa: outra.T, loja: undefined, numero: 'n-2' });
      await p.mandar(l, { ...s, origem: { produto: 'orzuni', regra: 'x' }, chave: 'orzuni/totem/1' });
      await p.mandar(l, { ...sugestaoDoTipo('tv.parada', T, loja), origem: { produto: 'gogem', regra: 'x' }, chave: 'gogem/tv/1' });
      await p.mandar(l, { ...s, opcoes: [{ id: 'mudar', efeito: 'mudar_preco', nivel: 'pin', recomendada: true }] });
      await p.mandar(l, { ...s, opcoes: s.opcoes.map((o) => ({ ...o, nivel: 'ler' })) });
      const r = await p.q(`select produto, tipo, motivo, quantas::int as n from sugestao_de_fora_recusa order by motivo`);
      expect(r).toEqual([
        { produto: 'gogem', tipo: 'totem.parado', motivo: 'efeito_fora_do_tipo', n: 1 },
        { produto: 'gogem', tipo: 'totem.parado', motivo: 'nivel_mais_fraco', n: 1 },
        { produto: 'gogem', tipo: 'totem.parado', motivo: 'outra_empresa', n: 2 },
        { produto: 'gogem', tipo: 'totem.parado', motivo: 'outro_produto', n: 1 },
        { produto: 'gogem', tipo: 'tv.parada', motivo: 'tipo_de_outro', n: 1 },
      ]);
      expect(await p.guardadas(T)).toEqual([]);
      expect(JSON.stringify(await p.q(`select * from sugestao_de_fora_recusa`))).not.toMatch(/SEGREDO|mudar_preco/);

      // O que a Diretoria lê no console: somado por produto, assunto e motivo, nos últimos 30 dias; a de antes fica de fora.
      await p.q(`insert into sugestao_de_fora_recusa (dia, produto, tipo, motivo, quantas, ultima_em) values
        ((now() - interval '3 days')::date, 'gogem', 'totem.parado', 'outra_empresa', 5, now() - interval '3 days'),
        ((now() - interval '40 days')::date, 'orzuni', 'desconhecido', 'outro_produto', 9, now() - interval '40 days')`);
      const tokens = new IntegracaoTokenService(p.db, new AuditoriaService(p.db));
      const lido = await tokens.sugestoesRecusadas();
      expect(lido).toMatchObject({ ligada: true, dias: 30, total: 11 });
      expect(lido.linhas).toHaveLength(5);
      expect(lido.linhas.find((x) => x.quantas === 7)).toMatchObject({
        sistema: 'GoGeM', assunto: 'Totem parado', porque: 'Falou de uma empresa ou de uma loja que não é a da ligação', ultimaEm: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      });
      expect(JSON.stringify(lido)).not.toContain(T);
      // Sem a tabela (a instalação sem a 671) não há o que contar, e a tela abre.
      const semA671 = { execute: async () => { throw Object.assign(new Error('x'), { code: '42P01' }); } };
      expect(await new IntegracaoTokenService(semA671 as any, {} as any).sugestoesRecusadas()).toEqual({ ligada: true, dias: 30, total: 0, linhas: [] });
      const fora = { execute: async () => { throw Object.assign(new Error('x'), { code: '57P01' }); } };
      await expect(new IntegracaoTokenService(fora as any, {} as any).sugestoesRecusadas()).rejects.toThrow();
    });
  });
}
