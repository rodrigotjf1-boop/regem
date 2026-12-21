import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { problemasDoGatilho } from '../../dms/integracao-dms';
import { AUTORIZACAO_LOJA, CLIENTES_INTEGRACAO, ESCOPOS_COM_CARIMBO, ESCOPOS_INTEGRACAO, ESCOPOS_SEM_CARIMBO } from './escopos';
import { RECUSA_PROPRIA_DO_ESCOPO } from './ligacao.regras';
import { PERMISSAO_NA_TELA } from './autorizacao-clique.regras';
import { manifestoDaPorta, ROTAS_DA_PORTA } from './manifesto-integracao';
import {
  corpoDoAvisoDoPedido,
  ESCOPO_DO_PEDIDO_DE_PLANO,
  FORMATOS_DO_PEDIDO,
  formatosValidos,
  hashDaResposta,
  instanteDoDiaDeDecidir,
  MAX_POR_FORMATO,
  MOTIVOS,
  MOTIVOS_DO_NAO_DEU,
  pedidoIgual,
  pedidoParaOLiame,
  periodoSeguinte,
  problemasDaResposta,
  respostaGuardada,
  TIPO_DO_AVISO_DO_PEDIDO,
} from './marketing-pedido-plano.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DE PLANO pelo Mister (P55, mig 603) — as regras sem banco: o "pedir um igual", a lista de formatos, as conferências
// da resposta, o instante do lembrete do dia de decidir, o aviso só gatilho e o que a permissão nova NÃO liga (V51). Dados
// fictícios.

const MIGRATION = readFileSync(join(__dirname, '../../../../database/migrations/603_marketing_pedido_plano.sql'), 'utf8');
const LINK = 'https://app.agencialiame.com/planos/123';

const blocos = (plano: any, vendas?: any) => ({ plano, ...(vendas ? { vendas } : {}) });

describe('pedido de plano — o "pedir um igual" (D-PC-98: só campos)', () => {
  it('o período seguinte tem o mesmo tamanho e começa no dia depois do fim', () => {
    expect(periodoSeguinte('2027-01-11', '2027-02-10')).toEqual({ de: '2027-02-11', ate: '2027-03-13' });
    expect(periodoSeguinte('2027-02-01', '2027-02-28')).toEqual({ de: '2027-03-01', ate: '2027-03-28' });
    expect(periodoSeguinte('2028-02-29', '2028-02-29')).toEqual({ de: '2028-03-01', ate: '2028-03-01' });
  });

  it('período torto, ao contrário ou maior que 92 dias: nada a copiar', () => {
    expect(periodoSeguinte('2027-02-30', '2027-03-10')).toBeNull();
    expect(periodoSeguinte('2027-03-10', '2027-03-01')).toBeNull();
    expect(periodoSeguinte('2027-01-01', '2027-04-30')).toBeNull(); // 120 dias
    expect(periodoSeguinte('2027-01-01', '2027-04-02')).toEqual({ de: '2027-04-03', ate: '2027-07-03' }); // 92 dias
    expect(periodoSeguinte(undefined, '2027-01-01')).toBeNull();
  });

  it('o igual leva os planejados de cada formato, o objetivo e o produto em destaque — nada da conversa', () => {
    const r = pedidoIgual(
      blocos(
        {
          inicio: '2027-01-11',
          fim: '2027-02-10',
          objetivo: 'engajamento',
          formatos: [
            { formato: 'reels', planejados: 4, publicados: 3 },
            { formato: 'carrossel', planejados: 0 },
            { formato: 'stories', planejados: 250 },
            { formato: 'reels', planejados: 9 },
            { formato: 'podcast', planejados: 2 },
          ],
        },
        { produto_destacado: { nome: '  Hambúrguer da casa  ' } },
      ),
    );
    expect(r).toEqual({
      periodoDe: '2027-02-11',
      periodoAte: '2027-03-13',
      formatos: [
        { formato: 'reels', quantidade: 4 },
        { formato: 'stories', quantidade: 100 },
      ],
      objetivo: 'engajamento',
      produto: 'Hambúrguer da casa',
    });
  });

  it('sem o bloco do plano, sem período ou sem nada planejado: o motivo, nunca um plano inventado', () => {
    expect(pedidoIgual(null)).toEqual({ falta: 'sem_plano' });
    expect(pedidoIgual({})).toEqual({ falta: 'sem_plano' });
    expect(pedidoIgual(blocos({ inicio: '2027-01-11' }))).toEqual({ falta: 'sem_periodo' });
    expect(pedidoIgual(blocos({ inicio: '2027-01-11', fim: '2027-02-10', formatos: [{ formato: 'reels', planejados: 0 }] }))).toEqual({
      falta: 'sem_formatos',
    });
  });

  it('o objetivo fora do formato de chave fica de fora (não vira texto livre ao Liame)', () => {
    const r = pedidoIgual(blocos({ inicio: '2027-01-11', fim: '2027-01-17', objetivo: 'Vender MAIS!', formatos: [{ formato: 'foto', planejados: 2 }] }));
    expect(r).toMatchObject({ objetivo: null, produto: null });
  });
});

describe('pedido de plano — a lista de formatos', () => {
  it('aceita formato conhecido, sem repetir, de 1 a 100', () => {
    expect(formatosValidos([{ formato: 'reels', quantidade: 1 }, { formato: 'video', quantidade: 100 }])).toEqual([
      { formato: 'reels', quantidade: 1 },
      { formato: 'video', quantidade: 100 },
    ]);
  });

  it.each([
    ['vazia', []],
    ['não lista', { formato: 'reels', quantidade: 1 }],
    ['formato desconhecido', [{ formato: 'podcast', quantidade: 1 }]],
    ['repetido', [{ formato: 'reels', quantidade: 1 }, { formato: 'reels', quantidade: 2 }]],
    ['zero', [{ formato: 'reels', quantidade: 0 }]],
    ['acima de 100', [{ formato: 'reels', quantidade: 101 }]],
    ['fração', [{ formato: 'reels', quantidade: 1.5 }]],
    ['número em texto', [{ formato: 'reels', quantidade: '2' }]],
    ['mais que os 5 formatos', ['foto', 'carrossel', 'reels', 'stories', 'video', 'foto'].map((formato) => ({ formato, quantidade: 1 }))],
  ])('recusa: %s', (_nome, v) => {
    expect(formatosValidos(v)).toBeNull();
  });

  it('a migration aceita os mesmos formatos e a mesma quantidade (o check da coluna e o das regras andam juntos)', () => {
    // Lê do CAMINHO do check (um comentário com os nomes não passaria) e compara com a lista das regras, nos dois sentidos.
    const doCheck = [...MIGRATION.matchAll(/@\.formato == "([a-z]+)"/g)].map((m) => m[1]);
    expect([...doCheck].sort()).toEqual([...FORMATOS_DO_PEDIDO].sort());
    expect(MIGRATION).toContain(`@.quantidade >= 1 && @.quantidade <= ${MAX_POR_FORMATO}`);
    expect(MIGRATION).toContain(`jsonb_array_length(formatos) between 1 and ${FORMATOS_DO_PEDIDO.length}`);
  });
});

describe('pedido de plano — o que a porta entrega ao Liame', () => {
  it('só os campos: sem o colaborador, sem o aviso, sem a resposta', () => {
    const p = pedidoParaOLiame({
      id: '1f0c2a3b-0000-4000-8000-000000000013',
      unidade_id: '1f0c2a3b-0000-4000-8000-000000000001',
      situacao: 'buscado',
      criado_em: new Date('2027-01-05T12:00:00Z'),
      vence_em: '2027-01-05T14:00:00Z',
      buscado_em: '2027-01-05T12:01:00Z',
      nome_de_quem_pediu: 'Ana',
      pedido_por: '1f0c2a3b-0000-4000-8000-0000000000ff',
      aviso_id: '1f0c2a3b-0000-4000-8000-0000000000aa',
      periodo_de: '2027-02-11',
      periodo_ate: '2027-03-13',
      formatos: [{ formato: 'reels', quantidade: 4 }],
      objetivo: 'engajamento',
      produto_destaque: null,
      resposta: { situacao: 'pronto' },
    });
    expect(p).toEqual({
      id: '1f0c2a3b-0000-4000-8000-000000000013',
      loja_id: '1f0c2a3b-0000-4000-8000-000000000001',
      situacao: 'buscado',
      pedido_em: '2027-01-05T12:00:00.000Z',
      vence_em: '2027-01-05T14:00:00.000Z',
      buscado_em: '2027-01-05T12:01:00.000Z',
      pedido_por: { nome: 'Ana' },
      periodo: { inicio: '2027-02-11', fim: '2027-03-13' },
      formatos: [{ formato: 'reels', quantidade: 4 }],
      objetivo: 'engajamento',
      produto_destaque: null,
    });
    expect(JSON.stringify(p)).not.toContain('0000000000ff');
    expect(JSON.stringify(p)).not.toContain('0000000000aa');
  });
});

describe('pedido de plano — a resposta do Liame', () => {
  it('as conferências que cruzam campos', () => {
    expect(problemasDaResposta({ situacao: 'pronto', plano: { inicio: '2027-02-11', fim: '2027-03-13' } })).toEqual([]);
    expect(problemasDaResposta({ situacao: 'nao_deu', motivo: 'limite_do_mes' })).toEqual([]);
    expect(problemasDaResposta({ situacao: 'ja_havia', quem_pediu: 'Bia', pedido_em: '2027-01-05T09:00:00-03:00' })).toEqual([]);
    expect(problemasDaResposta({ situacao: 'nao_deu' })).toEqual(['motivo: obrigatório quando a situação é "nao_deu"']);
    expect(problemasDaResposta({ situacao: 'pronto', motivo: 'outro', plano: {} })).toEqual(['motivo: só quando a situação é "nao_deu"']);
    expect(problemasDaResposta({ situacao: 'pronto' })).toEqual(['plano: obrigatório quando a situação é "pronto"']);
    expect(problemasDaResposta({ situacao: 'nao_deu', motivo: 'outro', plano: {} })).toEqual(['plano: não vai quando a situação é "nao_deu"']);
    expect(problemasDaResposta({ situacao: 'pronto', plano: {}, quem_pediu: 'Bia' })).toEqual(['quem_pediu e pedido_em: só quando a situação é "ja_havia"']);
    expect(problemasDaResposta({ situacao: 'pronto', plano: { inicio: '2027-03-13', fim: '2027-02-11' } })).toEqual([
      'plano.fim: não pode ser antes de plano.inicio',
    ]);
  });

  it('o guardado leva só o conferido: o link só do Liame, o resto nulo', () => {
    const g = respostaGuardada({
      situacao: 'pronto',
      plano: { inicio: '2027-02-11', fim: '2027-03-13', postagens: 12, custo_usd: 0.42, fotos_faltando: 3, decidir_ate: '2027-02-09', link: LINK },
    });
    expect(g).toEqual({
      situacao: 'pronto',
      motivo: null,
      plano: { inicio: '2027-02-11', fim: '2027-03-13', postagens: 12, custo_usd: 0.42, fotos_faltando: 3, decidir_ate: '2027-02-09', link: LINK },
      quem_pediu: null,
      pedido_em: null,
    });
    expect(respostaGuardada({ situacao: 'pronto', plano: { link: 'https://exemplo.invalid/x', decidir_ate: '2027-02-30' } }).plano).toMatchObject({
      link: null,
      decidir_ate: null,
    });
    expect(respostaGuardada({ situacao: 'ja_havia', quem_pediu: 'Bia', pedido_em: '2027-01-05T09:00:00-03:00' })).toMatchObject({
      quem_pediu: 'Bia',
      pedido_em: expect.stringMatching(/^2027-01-05T12:00:00/),
    });
  });

  it('o resumo da resposta não depende da ordem das chaves (a repetição igual é a mesma)', () => {
    const a = hashDaResposta({ situacao: 'pronto', plano: { inicio: '2027-02-11', fim: '2027-03-13' } });
    const b = hashDaResposta({ plano: { fim: '2027-03-13', inicio: '2027-02-11' }, situacao: 'pronto' });
    expect(a).toBe(b);
    expect(a).not.toBe(hashDaResposta({ situacao: 'pronto', plano: { inicio: '2027-02-11', fim: '2027-03-14' } }));
  });

  it('os motivos do "não deu" casam o check da migration e cada um tem a frase escrita pelo Regem', () => {
    const regra = /^[a-z][a-z_]{1,39}$/;
    expect(MIGRATION).toContain("motivo ~ '^[a-z][a-z_]{1,39}$'");
    for (const m of MOTIVOS) {
      expect(m).toMatch(regra);
      expect(MOTIVOS_DO_NAO_DEU[m].length).toBeGreaterThan(10);
    }
  });
});

describe('pedido de plano — o lembrete do dia de decidir (D-PC-101)', () => {
  it('é o dia de decidir às 9h no fuso da loja', () => {
    expect(instanteDoDiaDeDecidir('2027-02-09', 'America/Sao_Paulo')?.toISOString()).toBe('2027-02-09T12:00:00.000Z');
    expect(instanteDoDiaDeDecidir('2027-02-09', 'America/Manaus')?.toISOString()).toBe('2027-02-09T13:00:00.000Z');
    expect(instanteDoDiaDeDecidir('2027-02-09', 'America/Noronha')?.toISOString()).toBe('2027-02-09T11:00:00.000Z');
  });

  it('o fuso torto cai no de São Paulo; o dia torto não tem lembrete', () => {
    expect(instanteDoDiaDeDecidir('2027-02-09', 'Lugar/Nenhum')?.toISOString()).toBe('2027-02-09T12:00:00.000Z');
    expect(instanteDoDiaDeDecidir('2027-02-30', 'America/Sao_Paulo')).toBeNull();
    expect(instanteDoDiaDeDecidir(null, 'America/Sao_Paulo')).toBeNull();
    expect(instanteDoDiaDeDecidir('09/02/2027', 'America/Sao_Paulo')).toBeNull();
  });
});

describe('pedido de plano — o aviso ao Liame é só gatilho', () => {
  it('o corpo leva o tipo, o número e a loja — sem dado pessoal, sem objeto', () => {
    const corpo = corpoDoAvisoDoPedido('1f0c2a3b-0000-4000-8000-000000000013', '1f0c2a3b-0000-4000-8000-000000000001');
    expect(Object.keys(corpo).sort()).toEqual(['id', 'loja_id', 'tipo']);
    expect(problemasDoGatilho(corpo, TIPO_DO_AVISO_DO_PEDIDO)).toEqual([]);
  });

  it('o manifesto publica o aviso com a permissão nova e as 3 rotas com ela', () => {
    const aviso = (((manifestoDaPorta() as any)['x-dms-avisos'] ?? []) as any[]).find((a: any) => a.tipo === TIPO_DO_AVISO_DO_PEDIDO);
    expect(aviso).toMatchObject({ permissao: ESCOPO_DO_PEDIDO_DE_PLANO });
    expect(problemasDoGatilho(aviso!.exemplo, TIPO_DO_AVISO_DO_PEDIDO)).toEqual([]);
    const rotas = ROTAS_DA_PORTA.filter((r: any) => r.permissao === ESCOPO_DO_PEDIDO_DE_PLANO).map((r: any) => `${r.metodo} ${r.caminho}`);
    expect(rotas.sort()).toEqual([
      'GET /api/v1/integracao/marketing/pedidos-de-plano',
      'GET /api/v1/integracao/marketing/pedidos-de-plano/{id}',
      'POST /api/v1/integracao/marketing/pedidos-de-plano/{id}/resposta',
    ]);
  });
});

describe('pedido de plano — o que a permissão nova NÃO liga (V51)', () => {
  it('existe, sem carimbo, e só pelo clique: fora do console e fora da página antiga da loja', () => {
    expect(ESCOPOS_INTEGRACAO).toContain(ESCOPO_DO_PEDIDO_DE_PLANO);
    expect(ESCOPOS_SEM_CARIMBO).toContain(ESCOPO_DO_PEDIDO_DE_PLANO);
    expect(ESCOPOS_COM_CARIMBO).not.toContain(ESCOPO_DO_PEDIDO_DE_PLANO);
    for (const c of Object.values(CLIENTES_INTEGRACAO)) expect(c.escopos).not.toContain(ESCOPO_DO_PEDIDO_DE_PLANO);
    for (const a of Object.values(AUTORIZACAO_LOJA)) {
      expect(a.sempre).not.toContain(ESCOPO_DO_PEDIDO_DE_PLANO);
      expect(a.opcionais.map((o) => o.escopo)).not.toContain(ESCOPO_DO_PEDIDO_DE_PLANO);
    }
  });

  it('a falta dela tem a recusa própria (o Liame para de buscar), e a tela do clique tem o texto do protótipo', () => {
    expect(RECUSA_PROPRIA_DO_ESCOPO[ESCOPO_DO_PEDIDO_DE_PLANO]).toMatchObject({ codigo: 'permissao-retirada' });
    expect(PERMISSAO_NA_TELA[ESCOPO_DO_PEDIDO_DE_PLANO]).toMatchObject({ curta: 'os pedidos de plano' });
  });

  it('nenhuma rota de leitura de vendas, clientes ou cupom aceita só ela', () => {
    const outras = ROTAS_DA_PORTA.filter((r: any) => !r.caminho.includes('/marketing/pedidos-de-plano'));
    for (const r of outras) expect(r.permissao).not.toBe(ESCOPO_DO_PEDIDO_DE_PLANO);
  });
});
