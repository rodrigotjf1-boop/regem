import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { IfoodAvaliacoesPoller } from '../integracoes/ifood/ifood-avaliacoes.poller';
import { guardarDeFora, type DeFora } from './avaliacoes-de-fora';
import { AGORA, naLoja, type BancoDasAvaliacoes, type QuemMexe } from './banco-das-avaliacoes.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A LEITURA DO iFOOD contra o banco: a rotina que já alimentava a Central também enche a lista, sem mudar nada do que ela fazia.

export function provaDaLeitura(banco: BancoDasAvaliacoes): void {
  const { T, T2 } = banco;
  const LEU = AGORA.getTime();
  const item = (externoId: string, m: Partial<DeFora> = {}): DeFora => ({ externoId, nota: 2, texto: 'Veio frio.', avaliadaEm: naLoja('2027-01-13', '20:00'), noLugar: 'aberta', ...m });
  const guardar = (itens: DeFora[], lojaId: string | null = null, tenantId = T, leuEm = LEU) => guardarDeFora(banco.db, { tenantId, lugar: 'ifood', lojaId }, itens, leuEm);
  const todas = () => banco.q(`select *, avaliada_em::text as em from avaliacao_externa where tenant_id = $1 order by externo_id`, [T]);

  describe('guardar o que o lugar mostrou', () => {
    it('a mesma lida duas vezes é uma linha só, e a versão só sobe quando algo muda', async () => {
      expect(await guardar([item('a'), item('b'), item('a', { nota: 3 })], banco.centro.id)).toEqual({ novas: 2, mudaram: 0 });
      expect(await guardar([item('a', { nota: 3 }), item('b')], banco.centro.id)).toEqual({ novas: 0, mudaram: 0 });
      expect(await guardar([item('a', { nota: 3 }), item('b', { texto: 'Veio frio e sem molho.' })], banco.centro.id)).toEqual({ novas: 0, mudaram: 1 });
      expect((await todas()).map((x) => [x.externo_id, Number(x.nota), x.texto, x.versao, x.unidade_id])).toEqual([
        ['a', 3, 'Veio frio.', 1, banco.centro.id], ['b', 2, 'Veio frio e sem molho.', 2, banco.centro.id],
      ]);
    });

    it('duas leituras ao mesmo tempo não repetem nem se atropelam', async () => {
      const lote = Array.from({ length: 30 }, (_, i) => item(`x${String(i).padStart(2, '0')}`));
      const r = await Promise.all([guardar(lote, banco.centro.id), guardar([...lote].reverse(), banco.centro.id), guardar(lote, banco.centro.id)]);
      expect(r.reduce((t, x) => t + x.novas, 0)).toBe(30);
      expect(await todas()).toHaveLength(30);
    });

    it('acha o pedido pelo número do iFood, só os desta empresa, e a loja vem dele', async () => {
      const [meu, alheio] = [randomUUID(), randomUUID()];
      const pedido = await banco.pedido(banco.norte, '4858', { externo: meu });
      await banco.pedido(null, '9999', { externo: alheio, t: T2 });
      await guardar([item('a', { pedidoExterno: meu, pedidoNumero: '77' }), item('b', { pedidoExterno: alheio, pedidoNumero: '88' })]);
      expect((await todas()).map((x) => [x.pedido_id, x.pedido_numero, x.unidade_id])).toEqual([[pedido, '4858', banco.norte.id], [null, '88', null]]);
    });

    it('um texto com um caractere que o banco não guarda não derruba os outros do lote', async () => {
      await guardar([item('a', { texto: 'Veio frio\u0000 \ud83d' }), item('b', { texto: 'Bom 😀' })], banco.centro.id);
      expect((await todas()).map((x) => x.texto)).toEqual(['Veio frio', 'Bom 😀']);
    });

    it('quando o cliente muda o que escreveu, o texto que estava pronto sai: ele respondia ao anterior', async () => {
      await guardar([item('a'), item('b')], banco.centro.id);
      await banco.q(`update avaliacao_externa set proposta = 'Desculpe pelo frio.', proposta_tentativas = 2 where tenant_id = $1`, [T]);
      await guardar([item('a', { texto: 'Mudei de ideia, estava ótimo.', nota: 4 }), item('b', { pedidoNumero: '12' })], banco.centro.id);
      expect((await todas()).map((x) => [x.proposta, x.proposta_tentativas])).toEqual([[null, 0], ['Desculpe pelo frio.', 2]]);
    });
  });

  describe('a rotina do iFood', () => {
    let quem: QuemMexe;
    let integracao: string;
    let avisos: string[];
    const bruto = (id: string, o: object = {}) => ({ id, score: 2, comment: 'Veio frio.', createdAt: naLoja('2027-01-13', '20:00'), status: 'CREATED', customerName: 'Nome de Quem Avaliou', ...o });
    const rodar = async (resposta: any) => {
      const [l] = await banco.q(`select * from integracao where id = $1`, [integracao]);
      const ig = { id: l.id, tenantId: l.tenant_id, unidadeId: l.unidade_id, merchantId: l.merchant_id, clientId: '', clientSecret: '', token: null, config: l.config };
      const ifood: any = {
        integracoesAtivas: async () => [ig],
        avaliacoes: async () => {
          if (resposta instanceof Error) throw resposta;
          return resposta;
        },
      };
      await new IfoodAvaliacoesPoller(banco.db, ifood).tick();
    };
    const vencer = () => banco.q(`update integracao set config = config - 'avaliacoesUltimaVolta' where id = $1`, [integracao]);
    const leitura = async () => (await banco.q(`select config -> 'avaliacoesLeitura' as l from integracao where id = $1`, [integracao]))[0].l;

    beforeEach(async () => {
      quem = await banco.quemMexe();
      integracao = await banco.ifoodLigado({}, banco.centro);
      avisos = [];
      jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: any) => void avisos.push(String(m)));
    });
    afterEach(() => jest.restoreAllMocks());

    it('enche a lista e continua abrindo o caso da Central; a tela diz de quando é a leitura', async () => {
      await rodar({ ok: true, status: 200, itens: [bruto('av-1'), bruto('av-2', { score: 5, comment: 'Ótimo.' }), bruto('av-3', { status: 'PUBLISHED', createdAt: naLoja('2027-01-13', '19:00') })] });
      const t = await banco.avaliacoes().tela(quem.presidente, null);
      expect(t.itens.map((x) => [x.nota, x.sit, x.loja])).toEqual([[2, 'responder', 'Loja Centro'], [5, 'nao', 'Loja Centro'], [2, 'nao', 'Loja Centro']]);
      expect(t.leituras.ifood).toEqual({ situacao: 'ok', lida: { dia: '2027-01-14', hora: '10:00' } });
      expect(await banco.q(`select externo_id from atendimento_chamado where tenant_id = $1 and externo_id = 'avaliacao:av-1'`, [T])).toHaveLength(1);
      expect((await todas()).some((x) => JSON.stringify(x).includes('Nome de Quem'))).toBe(false);
    });

    it('fora do ar, nada vira respondida, a lista fica e a tela diz que ele não respondeu', async () => {
      await rodar({ ok: true, status: 200, itens: [bruto('av-1')] });
      const primeira = await leitura();
      for (const [resposta, situacao] of [[{ ok: false, status: 503 }, 'fora'], [new Error('fetch failed'), 'fora'], [{ ok: false, status: 403 }, 'acesso']] as const) {
        await vencer();
        await rodar(resposta);
        const t = await banco.avaliacoes().tela(quem.presidente, null);
        expect([t.leituras.ifood, t.itens.map((x) => x.sit)]).toEqual([{ situacao, lida: { dia: '2027-01-14', hora: '10:00' } }, ['responder']]);
        expect((await leitura()).ok).toBe(primeira.ok);
      }
      await vencer();
      await rodar({ ok: true, status: 200, itens: [bruto('av-1')] });
      expect((await leitura()).falha).toBeNull();
    });

    it('a que o banco não aceitou não derruba a Central, e o aviso não leva o que o cliente escreveu', async () => {
      await banco.q(`alter table avaliacao_externa rename to avaliacao_externa_fora`);
      try {
        await rodar({ ok: true, status: 200, itens: [bruto('av-1', { comment: 'Texto do cliente que não pode vazar' })] });
      } finally {
        await banco.q(`alter table avaliacao_externa_fora rename to avaliacao_externa`);
      }
      expect(await banco.q(`select 1 from atendimento_chamado where tenant_id = $1 and externo_id = 'avaliacao:av-1'`, [T])).toHaveLength(1);
      expect(avisos.join('\n')).toMatch(/não entraram na lista/);
      expect(avisos.join('\n')).not.toMatch(/não pode vazar/);
    });

    it('com a peça desligada, a rotina faz só o que sempre fez', async () => {
      const antes = process.env.AVALIACOES_COM_RESPOSTA;
      delete process.env.AVALIACOES_COM_RESPOSTA;
      try {
        await rodar({ ok: true, status: 200, itens: [bruto('av-1')] });
        await vencer();
        await rodar({ ok: false, status: 503 });
      } finally {
        process.env.AVALIACOES_COM_RESPOSTA = antes;
      }
      expect([await todas(), await leitura()]).toEqual([[], null]);
      expect(await banco.q(`select 1 from atendimento_chamado where tenant_id = $1 and externo_id = 'avaliacao:av-1'`, [T])).toHaveLength(1);
    });
  });

  describe('de onde veio cada leitura', () => {
    it('sem o iFood, com ele desligado e antes da primeira leitura, a tela diz cada um', async () => {
      const { presidente } = await banco.quemMexe();
      const situacao = async () => (await banco.avaliacoes().tela(presidente, null)).leituras.ifood.situacao;
      expect(await situacao()).toBe('sem_ifood');
      const id = await banco.ifoodLigado({ atendimentoIfood: { avaliacoes: false } });
      expect(await situacao()).toBe('desligado');
      const por = (config: object) => banco.q(`update integracao set config = $2 where id = $1`, [id, JSON.stringify({ atendimentoIfood: { avaliacoes: true }, ...config })]);
      await por({});
      expect(await situacao()).toBe('esperando');
      await por({ avaliacoesLeitura: { ok: '2027-01-14T09:00:00Z', falha: null } });
      expect(await situacao()).toBe('fora');
      await por({ avaliacoesLeitura: { ok: '2027-01-14T12:45:00Z', falha: null } });
      expect(await situacao()).toBe('ok');
    });
  });
}
