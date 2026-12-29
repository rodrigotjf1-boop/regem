import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { ApiDosAlimentos, COM_ARQUIVO, envio, ROTAS, type Como } from './api-dos-alimentos.teste-spec';
import type { BancoDosAlimentos } from './banco-dos-alimentos.teste-spec';
import { gravarAEquipe, type CenarioDaCozinha } from './equipe-da-cozinha.teste-spec';
import { gravarRespostas } from './respostas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PELA PORTA DA API, com os guardas de verdade: quem entra em cada rota, a peça desligada, o servidor da loja, o campo que a tela não manda e
// as respostas que o roteiro de tela usa. O que cada serviço faz está nas outras provas desta pasta.

const P = '/seguranca-alimentos';
const DO_FORA_DE_VENDA = ROTAS.filter((r) => r.includes(`${P}/fora-de-venda`));
const DOS_RECOLHIDOS = ROTAS.filter((r) => r.includes(`${P}/recolhidos`));
const DO_CASO = ROTAS.filter((r) => r.includes(`${P}/casos`));
const DE_CADA_UM = ROTAS.filter((r) => r.includes(`${P}/para-mim`));
const DA_EQUIPE = ROTAS.filter((r) => ![DO_FORA_DE_VENDA, DOS_RECOLHIDOS, DO_CASO, DE_CADA_UM].flat().includes(r));
/** O que continua com a peça desligada: ninguém fica com um prato preso, e Tarefas abre vazia. */
const SEMPRE = [`GET ${P}/fora-de-venda`, `GET ${P}/fora-de-venda/aprovacao`, `POST ${P}/fora-de-venda/:produtoId/voltar`, `GET ${P}/para-mim`];

/** Um pedido que nenhuma rota aceita: o campo que a tela não manda. Quem não entra é recusado antes dele. */
const comUmAMais = (rota: string): Como => {
  const vai = [rota.includes(':peca') ? 'manual' : randomUUID(), randomUUID()];
  return rota.startsWith('GET') ? { vai, consulta: { sintoma: 'x' } } : { vai, corpo: COM_ARQUIVO(rota) ? envio({ sintoma: 'x' }) : { sintoma: 'x' } };
};

export function provaDaPorta(banco: BancoDosAlimentos): void {
  const { q, T } = banco;

  describe('pela porta da API, com os guardas de verdade', () => {
    const api = new ApiDosAlimentos(banco);
    let c: CenarioDaCozinha;

    beforeAll(() => api.abrir());
    afterAll(() => api.fechar());
    beforeEach(async () => {
      api.limpar();
      c = await gravarAEquipe(banco);
    });

    /** O que esta frente gravou, ao todo. */
    const gravado = async (): Promise<number> => {
      const tabelas = ['config', 'funcao', 'mandado', 'fora_da_comida', 'pia', 'procedimento', 'assinatura', 'recolhido', 'cruzamento', 'lote', 'caso_passo', 'fora_de_venda'];
      const soma = [...tabelas.map((x) => `alimentos_${x}`), 'sst_curso', 'anvisa_leitura'].map((x) => `(select count(*) from ${x})`).join(' + ');
      return Number((await q(`select ${soma} + (select count(*) from audit_log where tenant_id = $1) as n`, [T]))[0].n);
    };
    const semPerfil = async (): Promise<void> => {
      await q(`update colaborador set perfil_acesso_id = null where tenant_id = $1`, [T]);
      await q(`delete from perfil_acesso where tenant_id = $1`, [T]);
    };
    /**
     * Alguém novo da loja com estas áreas, e mais nenhuma, no perfil de acesso dele ("estoque" só vê; "estoque: editar" também edita). A
     * empresa tem um perfil por nível: vale até o próximo.
     */
    const com = async (nivel: 'gerente' | 'supervisao' | 'execucao', ...areas: string[]): Promise<AuthUser> => {
      await semPerfil();
      const u = await banco.usuario(T, `Com ${areas.join(' e ') || 'nada'}`, nivel, banco.centro);
      const permissoes = Object.fromEntries(areas.map((a) => (a.startsWith('estoque') ? ['estoque', { ver: true, criar: true, editar: a === 'estoque: editar' }] : [a, true]))) as unknown as AuthUser['permissoes'];
      const perfil = await banco.novo('perfil_acesso', { tenant_id: T, nome: 'Perfil do teste', nivel, permissoes: JSON.stringify(permissoes) });
      await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [u.colaboradorId, perfil]);
      return { ...u, permissoes };
    };

    it('quem entra em cada rota: a equipe é do checklist; os recolhidos, também do estoque, que só grava com o "editar"; o fora de venda, dos pedidos e do cadastro; o caso, de quem atende', async () => {
      expect([DA_EQUIPE, DO_FORA_DE_VENDA, DE_CADA_UM, DOS_RECOLHIDOS, DO_CASO].map((l) => l.length)).toEqual([23, 5, 2, 6, 5]);
      const quem: [string, () => Promise<AuthUser>][] = [
        ['presidente', async () => c.presidente],
        ['checklist', () => com('gerente', 'checklist')], ['estoque', () => com('gerente', 'estoque')], ['estoque: editar', () => com('gerente', 'estoque: editar')],
        ['pedidos', () => com('gerente', 'pedidos')], ['loja', () => com('gerente', 'loja')],
        ['nada', () => com('gerente')], ['supervisão', () => com('supervisao', 'checklist', 'estoque', 'pedidos', 'loja')], ['cozinha', () => com('execucao', 'checklist')],
      ];
      const antes = await gravado();
      const entrou = new Map<string, string[]>(ROTAS.map((rota) => [rota, []]));
      for (const rota of ROTAS) expect([rota, (await api.pedir(null, rota, comUmAMais(rota))).status]).toEqual([rota, 401]);
      for (const [nome, entrar] of quem) {
        const u = await entrar();
        for (const rota of ROTAS) {
          const { status, corpo } = await api.pedir(u, rota, comUmAMais(rota));
          // O guarda recusa sem código; quem passa por ele para no campo a mais.
          expect([rota, nome, status, corpo.code]).toEqual([rota, nome, ...(status === 403 ? [403, undefined] : [400, 'CORPO_INVALIDO'])]);
          if (status === 400) entrou.get(rota)!.push(nome);
        }
      }
      await semPerfil();
      const entram = (rotas: string[]): string[] => [...new Set(rotas.map((r) => entrou.get(r)!.join(', ')))];
      expect(entram(DA_EQUIPE)).toEqual(['presidente, checklist']);
      const leem = (rota: string): boolean => rota.startsWith('GET ');
      expect([entram(DOS_RECOLHIDOS.filter(leem)), entram(DOS_RECOLHIDOS.filter((r) => !leem(r)))]).toEqual([['presidente, checklist, estoque, estoque: editar'], ['presidente, checklist, estoque: editar']]);
      expect(entram(DO_FORA_DE_VENDA)).toEqual(['presidente, checklist, estoque: editar, pedidos, loja']);
      expect(entram(DO_CASO)).toEqual(['presidente, pedidos, supervisão']);
      expect(entram(DE_CADA_UM)).toEqual(['presidente, checklist, estoque, estoque: editar, pedidos, loja, nada, supervisão, cozinha']);
      expect(await gravado()).toBe(antes);
    });

    it('nenhuma rota aceita um campo que a tela não manda: volta o nome dele, e nada é lido nem gravado', async () => {
      const antes = await gravado();
      for (const rota of ROTAS) {
        const { status, corpo } = await api.pedir(c.presidente, rota, comUmAMais(rota));
        expect([rota, status, corpo.code, corpo.message]).toEqual([rota, 400, 'CORPO_INVALIDO', expect.stringContaining('Campo que a tela não manda: "sintoma".')]);
      }
      expect(await gravado()).toBe(antes);
      expect([api.fora.impressas, api.fora.site.pedidos]).toEqual([[], []]);
    });

    it('desligada, toda rota diz que não está disponível, com o pedido certo ou errado; os fora de venda continuam à mão, e Tarefas abre vazia', async () => {
      const antes = await gravado();
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      try {
        for (const u of [c.presidente, c.gerente])
          for (const rota of ROTAS.filter((r) => !SEMPRE.includes(r)))
            for (const como of [comUmAMais(rota), { vai: ['x', 'x'] }]) {
              const { status, corpo } = await api.pedir(u, rota, como);
              expect([rota, status, corpo.code]).toEqual([rota, 409, 'ALIMENTOS_INDISPONIVEL']);
            }
        expect((await api.pedir(c.gente ? { ...c.gerente, categoria: 'execucao' } as AuthUser : null, `GET ${P}/para-mim`)).corpo).toEqual({ curso: null, leituras: [] });
        expect((await api.pedir(c.gerente, `GET ${P}/fora-de-venda`)).corpo).toEqual({ itens: [], podeVoltar: true });
        expect((await api.pedir(c.gerente, `GET ${P}/fora-de-venda/aprovacao`)).status).toBe(200);
        const voltar = { vai: [randomUUID()], corpo: { lojaIds: [banco.centro.id], visto: 'a'.repeat(24), pin: '000000' } };
        expect((await api.pedir(c.gerente, `POST ${P}/fora-de-venda/:produtoId/voltar`, voltar)).corpo.code).not.toBe('ALIMENTOS_INDISPONIVEL');
      } finally {
        process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      }
      expect(await gravado()).toBe(antes);
    });

    it('no servidor da loja as rotas não existem', async () => {
      process.env.EDGE_MODE = 'true';
      const daLoja = await api.subir();
      try {
        for (const rota of ROTAS) {
          const { status, corpo } = await api.pedir(c.presidente, rota, comUmAMais(rota), daLoja);
          expect([rota, status, corpo.message]).toEqual([rota, 404, 'Not Found']);
        }
      } finally {
        delete process.env.EDGE_MODE;
        await daLoja.close();
      }
    });

    it('a pasta, o cartaz e o papel do caso descem como arquivo, com nome; a foto grande demais é recusada antes de subir', async () => {
      const caso = await banco.caso({ numero: '4821' });
      const loja = { consulta: { lojaId: banco.centro.id } };
      for (const [rota, como, nome] of [
        [`GET ${P}/pasta.pdf`, loja, /Pasta para a fiscaliza/], [`GET ${P}/cartaz.pdf`, loja, /\.pdf"/], [`GET ${P}/casos/:id/pdf`, { vai: [caso] }, /\.pdf"/],
      ] as [string, Como, RegExp][]) {
        const r = await api.chamar(c.presidente, rota, como);
        expect([rota, r.status, r.headers.get('content-type'), r.headers.get('cache-control')]).toEqual([rota, 200, 'application/pdf', 'no-store']);
        expect(r.headers.get('content-disposition')).toMatch(nome);
        expect(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
      }
      const grande = Buffer.alloc(8 * 1024 * 1024 + 1);
      for (const rota of ROTAS.filter(COM_ARQUIVO)) expect((await api.pedir(c.presidente, rota, { vai: [randomUUID()], corpo: envio({}, grande) })).status).toBe(413);
    });

    it('as respostas que os roteiros de tela usam são as daqui (GRAVAR_RESPOSTAS=1 grava)', async () => {
      await gravarRespostas(banco, api, c);
    }, 240_000);
  });
}
