import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ehTrava,
  emQueLojas,
  fraseForaDeVenda,
  MOTIVO_FORA_DE_VENDA,
  ONDE_VOLTA_A_VENDER,
  recusaForaDeVenda,
  textoAoCliente,
  travaValeAqui,
  type OndeEstaTravado,
} from './fora-de-venda';

// O PRODUTO TIRADO DE VENDA, sem banco: o motivo que faz de uma pausa a trava é o mesmo no servidor da loja, o caminho que a recusa manda
// abrir existe, e nenhuma frase diz por que o prato saiu. Cada caminho que religa um produto está nas specs com Postgres
// (`cardapio/fora-de-venda-pg.spec.ts`, `vendas/fora-de-venda-nas-vendas-pg.spec.ts`, `sync/fora-de-venda-no-sync-pg.spec.ts`).

const RAIZ = join(__dirname, '..', '..', '..');
const ler = (...p: string[]) => readFileSync(join(RAIZ, ...p), 'utf8');

const loja = (nome: string, id = nome) => ({ id, nome });
const onde = (todas: boolean, ...lojas: string[]): OndeEstaTravado => ({ nome: 'Prato de teste', todas, lojas: lojas.map((l) => loja(l)) });

describe('o produto tirado de venda (sem banco)', () => {
  it('o servidor da loja conhece a trava pelo mesmo motivo, letra por letra', () => {
    // O `sync-daemon.mjs` não importa do servidor: o texto está escrito lá. Diferente, a loja trataria a trava como um esgotado comum.
    const daemon = ler('backend', 'edge', 'sync-daemon.mjs');
    expect(daemon).toContain(`= '${MOTIVO_FORA_DE_VENDA}')`);
    expect(MOTIVO_FORA_DE_VENDA).not.toContain("'"); // entra entre aspas simples no SQL de lá
    // E o texto gravado não muda: a linha com o texto antigo deixaria de ser trava, e o produto voltaria sozinho.
    expect(MOTIVO_FORA_DE_VENDA).toBe('Tirado de venda: volta com o PIN');
  });

  it('só o motivo exato é a trava: o esgotado do estoque e o vazio não são', () => {
    expect(ehTrava(MOTIVO_FORA_DE_VENDA)).toBe(true);
    for (const m of [null, undefined, '', 'Estoque do insumo esgotado', 'Sem estoque', `${MOTIVO_FORA_DE_VENDA} `, 'Fora de venda em todas as lojas'])
      expect(ehTrava(m)).toBe(false);
  });

  it('o caminho que a recusa manda abrir existe no menu', () => {
    const [menu, aba] = ONDE_VOLTA_A_VENDER.split(' › ');
    expect(ler('frontend', 'src', 'components', 'app-shell', 'shell.tsx')).toContain(`label: '${menu}'`);
    expect(ler('frontend', 'src', 'components', 'cadastros', 'cadastros-hub.tsx')).toContain(`>${aba}</h3>`);
  });

  it('em que lojas: uma, várias, todas e a empresa sem loja cadastrada', () => {
    expect(emQueLojas(onde(false, 'Centro'))).toBe('na loja Centro');
    expect(emQueLojas(onde(true, 'Centro'))).toBe('na loja Centro'); // a empresa de uma loja só
    expect(emQueLojas(onde(false, 'Centro', 'Norte'))).toBe('nas lojas Centro, Norte');
    expect(emQueLojas(onde(true, 'Centro', 'Norte'))).toBe('em todas as lojas');
    expect(emQueLojas(onde(true))).toBe('');
  });

  it('religar à mão esbarra na trava desta loja ou na de todas; a de outra loja não esbarra', () => {
    expect(travaValeAqui(undefined, 'Centro')).toBe(false);
    expect(travaValeAqui(onde(false, 'Centro'), 'Centro')).toBe(true);
    expect(travaValeAqui(onde(false, 'Centro'), 'Norte')).toBe(false);
    expect(travaValeAqui(onde(false, 'Centro'), null)).toBe(false); // em "todas as lojas": segue, e a resposta diz onde continua fora
    expect(travaValeAqui(onde(true, 'Centro', 'Norte'), null)).toBe(true);
    expect(travaValeAqui(onde(true), null)).toBe(true);
  });

  it('a recusa diz o quê, onde e quem devolve; nem a loja nem o cliente leem por que o prato saiu', () => {
    const r = recusaForaDeVenda([{ id: 'p1', nome: 'X-bacon de teste' }]);
    expect(r.getStatus()).toBe(409);
    expect(r.getResponse()).toEqual({
      statusCode: 409,
      code: 'FORA_DE_VENDA',
      message:
        'X-bacon de teste: fora de venda nesta loja. Quem volta a vender é o gerente ou o presidente, com o PIN, em Cadastros › Cardápio.',
      details: { produtos: [{ id: 'p1', nome: 'X-bacon de teste' }], onde: ONDE_VOLTA_A_VENDER },
    });
    expect(fraseForaDeVenda([{ nome: 'A' }, { nome: 'B' }], 'nas lojas Centro, Norte')).toMatch(/^A, B: fora de venda nas lojas Centro, Norte\. /);
    expect(fraseForaDeVenda([{ nome: 'A' }], '')).toMatch(/^A: fora de venda\. /); // a empresa sem loja cadastrada
    const aoCliente = textoAoCliente([{ id: 'p1', nome: 'X-bacon de teste' }]);
    expect(aoCliente).toBe('X-bacon de teste: não está disponível no momento. Tire do pedido para continuar.');
    for (const texto of [r.message, fraseForaDeVenda([{ nome: 'A' }]), aoCliente])
      expect(texto).not.toMatch(/pass(ou|ar) mal|recolh|vigil|anvisa|contamin|estragad|segur/i);
    expect(aoCliente).not.toMatch(/PIN|Cadastros|gerente/); // o cliente não lê o que é de dentro da loja
  });
});
