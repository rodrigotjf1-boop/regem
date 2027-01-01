import { hojeISO } from '../../../common/data';
import { respostasDoRoteiro } from '../../../common/respostas-do-roteiro.teste-spec';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { AutorizacaoLojaService } from '../../integracao-api/autorizacao-loja.service';
import { IntegracaoTokenService } from '../../integracao-api/integracao-token.service';
import { ENVIAR } from './banco-de-fora.teste-spec';
import type { PortaDeTeste } from './casa-de-fora.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE AS TELAS RECEBEM: Aplicativos conectados e o console da DMS, com os serviços de verdade. O roteiro `sugestoes-de-fora.mjs` usa estas respostas; para
// gravar de novo, a spec com GRAVAR_RESPOSTAS=1. Os cartões de "Para você" são da `mister-pecas-pg.spec.ts`, no arquivo dela. Tudo inventado.

export function provaDasTelas(casa: () => PortaDeTeste): void {
  describe('o que as telas recebem', () => {
    const doRoteiro = respostasDoRoteiro('sugestoes-de-fora-respostas.json');

    it('Aplicativos conectados: quem envia avisos ao Mister, e como fica depois de "Parar de receber os avisos"', async () => {
      const p = casa();
      const { T, lojas } = await p.empresa(['Loja Centro']);
      await p.q(`update empresa set nome = 'Burger da Praça' where id = $1`, [T]);
      const orzuni = await p.ligar('orzuni', T, lojas[0]);
      await p.ligar('gogem', T, lojas[0]);
      await p.ligar('regemboard', T, lojas[0], false);
      await p.ligar('regemcast', T, null);
      const auditoria = new AuditoriaService(p.db);
      const loja = new AutorizacaoLojaService(p.db, auditoria, new IntegracaoTokenService(p.db, auditoria));
      const dono = await p.pessoa(T, 'Ana Souza', 'presidente', null);
      const ler = async (nome: string): Promise<Record<string, unknown>> => {
        const r: any = await loja.aplicativos(dono);
        doRoteiro(`aplicativos · ${nome}`, r);
        return Object.fromEntries(r.aplicativos.map((a: any) => [a.cliente, a.acessos[0].envia ?? null]));
      };
      const avisa = { sugestoes: true };
      expect(await ler('ligados')).toEqual({ orzuni: avisa, gogem: avisa, regemboard: null, regemcast: avisa });
      doRoteiro('aplicativos · parou de receber', await loja.pararDeReceber(dono, orzuni.id, { permissao: ENVIAR }));
      expect(await ler('depois de parar')).toEqual({ orzuni: null, gogem: avisa, regemboard: null, regemcast: avisa });
    });

    it('o console: nenhuma recusa, as que houve, e a chave desligada', async () => {
      const p = casa();
      const tokens = new IntegracaoTokenService(p.db, new AuditoriaService(p.db));
      await p.q('delete from sugestao_de_fora_recusa');
      doRoteiro('console · nenhuma', await tokens.sugestoesRecusadas());
      const LINHAS = [
        ['gogem', 'totem.parado', 'outra_empresa', 12], ['orzuni', 'cardapio.item_fora_do_ar', 'efeito_fora_do_tipo', 3], ['regemcast', 'campanha.espera_aprovacao', 'nivel_mais_fraco', 1],
        ['regemboard', 'desconhecido', 'tipo_de_outro', 2], ['orzuni', 'tv.parada', 'outro_produto', 1],
      ] as const;
      for (const [i, [produto, tipo, motivo, quantas]] of LINHAS.entries())
        await p.q(`insert into sugestao_de_fora_recusa (dia, produto, tipo, motivo, quantas, ultima_em) values ($6, $1, $2, $3, $4, now() - make_interval(mins => $5))`, [produto, tipo, motivo, quantas, i, hojeISO()]);
      const r = await tokens.sugestoesRecusadas();
      doRoteiro('console · as que houve', r);
      expect(r).toMatchObject({ ligada: true, dias: 30, total: 19 });
      expect(r.linhas.map((l) => [l.sistema, l.assunto, l.quantas])).toEqual([
        ['GoGeM', 'Totem parado', 12], ['Orzuni', 'Item fora do ar no iFood', 3], ['RegemCast', 'Campanha esperando aprovação', 1], ['RegeMBoard', 'Assunto que o Regem não conhece', 2], ['Orzuni', 'TV parada', 1],
      ]);
      const antes = process.env.SUGESTOES_DE_FORA;
      delete process.env.SUGESTOES_DE_FORA;
      try {
        await p.q('delete from sugestao_de_fora_recusa');
        doRoteiro('console · desligada', await tokens.sugestoesRecusadas());
      } finally {
        process.env.SUGESTOES_DE_FORA = antes;
      }
    });
  });
}
