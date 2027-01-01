import type { RecadoNaCozinha } from '../../common/recado-a-cozinha';
import {
  type DetalheDaMudanca,
  PRAZO_DA_MUDANCA_MIN,
  abrirMudancasPeloApp,
  cuidarDasMudancasPeloApp,
  levarAsMudancasACozinha,
  mudancaParaOAtendente,
  mudancaPeloApp,
  mudancasPedidasNoApp,
  respostaDaMudanca,
  textoDoCaso,
} from './mudanca-pelo-app';
import { TEXTO_MAX, temContatoProibido } from './texto-do-chat';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O pedido de mudança que o cliente faz pelo app do iFood (CH-12 e CH-13 do `mockups/regem-chat-ponte-como-whatsapp.html`,
// ERR-1961), sem banco: reconhecer a mensagem, o que a equipe lê no caso, o que o robô diz e o que o atendente lê. O caso, o
// prazo, a cozinha e a rotina que fecha estão no `robo-do-chat-pg.spec.ts`.

const detalhe = (o: Partial<DetalheDaMudanca> = {}): DetalheDaMudanca => ({
  tipo: 'observacao',
  pedido: 'sem picles',
  em: '2026-12-25T23:41:00.000Z', // 20:41 em São Paulo
  ate: '2026-12-25T23:46:00.000Z',
  cozinha: null,
  ...o,
});

describe('reconhecer o pedido oficial (o começo do texto é o único sinal)', () => {
  it('os dois começos já vistos, com o que o cliente escreveu depois dos dois pontos', () => {
    expect(mudancaPeloApp('Quero adicionar observação do pedido: sem picles')).toEqual({ tipo: 'observacao', pedido: 'sem picles' });
    expect(mudancaPeloApp('Quero alterar itens do pedido: trocar o guaraná por coca')).toEqual({ tipo: 'itens', pedido: 'trocar o guaraná por coca' });
    // caixa, espaços, quebra de linha e o acento em duas partes (NFD) não mudam nada
    expect(mudancaPeloApp('  QUERO adicionar\nobservação do pedido :  sem picles ')).toEqual({ tipo: 'observacao', pedido: 'sem picles' });
    expect(mudancaPeloApp('Quero adicionar observação do pedido: sem picles'.normalize('NFD'))).toEqual({ tipo: 'observacao', pedido: 'sem picles' });
    expect(mudancaPeloApp('Quero adicionar observacao do pedido: sem picles')?.tipo).toBe('observacao');
  });
  it('o resto é conversa: sem o pedido, no meio da frase, o de endereço (nunca visto) e o vazio', () => {
    for (const t of [
      'Quero adicionar observação do pedido:',
      'Quero adicionar observação do pedido:   ',
      'Oi! Quero adicionar observação do pedido: sem picles',
      'Quero adicionar uma observação',
      'Quero alterar o endereço do pedido: Rua B, 2',
      'Quero alterar itens',
      '',
      null,
      undefined,
      42,
    ])
      expect(mudancaPeloApp(t)).toBeNull();
  });
  it('texto enorme é cortado em 300 letras', () => {
    expect(mudancaPeloApp(`Quero adicionar observação do pedido: ${'a'.repeat(900)}`)!.pedido).toHaveLength(300);
  });
});

describe('o que cada um lê', () => {
  it('a equipe: o que ele pediu, até quando aceitar no Gestor e se a cozinha já sabe', () => {
    expect(textoDoCaso(detalhe({ cozinha: 'cozinha' })).split('\n')).toEqual([
      'O cliente pediu no app do iFood para pôr uma observação no pedido:',
      '"sem picles"',
      'Aceite ou recuse no Gestor de Pedidos do iFood até 20:46. Sem resposta, o iFood mantém o pedido como estava.',
      'A cozinha já foi avisada: o recado está no cartão do pedido.',
    ]);
    expect(textoDoCaso(detalhe({ cozinha: 'loja' }))).toContain('O recado está no Painel do Delivery, e não na cozinha: veja com ela se ainda dá.');
    expect(textoDoCaso(detalhe({ cozinha: 'nao' }))).toContain('A cozinha NÃO foi avisada: passe o recado a ela.');
    expect(textoDoCaso(detalhe())).not.toContain('cozinha'); // ainda não se tentou: não diz nada
    const itens = textoDoCaso(detalhe({ tipo: 'itens', pedido: 'trocar o guaraná por coca' }));
    expect(itens).toContain('para mudar os itens do pedido:\n"trocar o guaraná por coca"');
    expect(itens).toContain('A cozinha não foi avisada: ela só muda o pedido se a loja aceitar.');
    const passou = textoDoCaso(detalhe({ cozinha: 'nao' }), true);
    expect(passou).toContain('O prazo do iFood para responder era até 20:46');
    expect(passou).not.toContain('Aceite ou recuse');
    expect(PRAZO_DA_MUDANCA_MIN).toBe(5);
  });

  it('o robô por regras: diz que a loja recebeu — nunca que aceitou, e sem contato', () => {
    const obs = respostaDaMudanca('observacao', 'MARIA SILVA');
    expect(obs).toBe('Oi, Maria! Recebemos a sua observação e já avisamos a loja. A resposta chega pelo app do iFood em alguns minutos.');
    expect(respostaDaMudanca('itens', null)).toBe('Recebemos o seu pedido de mudança e já avisamos a loja. A resposta chega pelo app do iFood em alguns minutos.');
    for (const t of [obs, respostaDaMudanca('itens', 'Ana')]) {
      expect(t.length).toBeLessThanOrEqual(TEXTO_MAX);
      expect(temContatoProibido(t)).toBe(false);
      expect(t).not.toMatch(/aceit|anotad|cozinha/i);
    }
  });

  it('o atendente: a hora, o pedido, o que já foi feito e quem responde — antes e depois do prazo', () => {
    const antes = new Date('2026-12-25T23:43:00Z');
    const depois = new Date('2026-12-25T23:50:00Z');
    expect(mudancaParaOAtendente(detalhe({ cozinha: 'cozinha' }), antes)).toBe(
      'Às 20:41 o cliente pediu pelo app do iFood a observação: "sem picles". O recado já está com a cozinha; a loja responde pelo app do iFood até 20:46.',
    );
    expect(mudancaParaOAtendente(detalhe({ cozinha: 'loja' }), antes)).toContain('O recado está na tela da loja, e a cozinha ainda não foi avisada: a loja vai ver com ela se ainda dá; a loja responde');
    for (const cozinha of ['nao', null] as const) expect(mudancaParaOAtendente(detalhe({ cozinha }), antes)).toContain('A loja foi avisada; a cozinha ainda não');
    expect(mudancaParaOAtendente(detalhe({ cozinha: 'cozinha' }), depois)).toContain('o prazo da loja no app acabou às 20:46 (sem resposta da loja, o pedido segue como estava)');
    const itens = mudancaParaOAtendente(detalhe({ tipo: 'itens', pedido: 'trocar o guaraná por coca' }), antes);
    expect(itens).toContain('para mudar os itens: "trocar o guaraná por coca"');
    expect(itens).toContain('A cozinha só muda se a loja aceitar.');
  });
});

describe('sem o que tratar, nada é lido nem gravado', () => {
  // O banco é um objeto vazio: qualquer leitura quebraria com TypeError.
  const semBanco = {} as any;
  const fala = (o: any = {}) => ({ id: 'm1', canal: 'ifood', pedidoId: 'p1', texto: 'Cadê meu pedido?', criadoEm: '2026-12-25T23:41:00Z', ...o }) as any;
  it('conversa comum, a 99 e a mensagem sem pedido ligado: nenhum caso, e a transação nem é tocada', async () => {
    const vazio = { novos: [], tratadas: new Set() };
    const oficial = 'Quero adicionar observação do pedido: sem picles';
    expect(await abrirMudancasPeloApp(semBanco, 't', [])).toEqual(vazio);
    expect(await abrirMudancasPeloApp(semBanco, 't', [fala()])).toEqual(vazio);
    expect(await abrirMudancasPeloApp(semBanco, 't', [fala({ canal: '99food', texto: oficial })])).toEqual(vazio);
    expect(await abrirMudancasPeloApp(semBanco, 't', [fala({ pedidoId: null, texto: oficial })])).toEqual(vazio);
    expect(await mudancasPedidasNoApp(semBanco, 't', [])).toEqual(new Map());
    expect(await levarAsMudancasACozinha(semBanco, undefined, undefined, 't', [], () => undefined)).toEqual([]);
  });
  it('a rotina não roda no servidor da loja (as tabelas são da nuvem)', async () => {
    const antes = process.env.EDGE_MODE;
    process.env.EDGE_MODE = 'true';
    try {
      expect(await cuidarDasMudancasPeloApp(semBanco, undefined, { warn: () => undefined })).toBe(0);
    } finally {
      if (antes === undefined) delete process.env.EDGE_MODE;
      else process.env.EDGE_MODE = antes;
    }
  });
  it('a rotina que falha avisa no registro e não derruba a volta; o banco sem as tabelas nem avisa', async () => {
    const avisos: string[] = [];
    const quebra = (erro: any) => ({ execute: async () => Promise.reject(erro) }) as any;
    expect(await cuidarDasMudancasPeloApp(quebra(new Error('caiu')), undefined, { warn: (t) => void avisos.push(t) })).toBe(0);
    expect(avisos).toEqual([expect.stringContaining('caiu')]);
    expect(await cuidarDasMudancasPeloApp(quebra(Object.assign(new Error('x'), { code: '42P01' })), undefined, { warn: (t) => void avisos.push(t) })).toBe(0);
    expect(avisos).toHaveLength(1);
  });
});

describe('levar a observação à cozinha nunca rejeita (V3): a que falha diz "a cozinha NÃO foi avisada"', () => {
  const caso = (o: Partial<DetalheDaMudanca> = {}) => ({ id: 'c1', pedido_id: 'p1', mensagem: 'x', detalhe: { mudancaPeloApp: detalhe(o) } });
  /** O banco de mentira: a leitura do pedido e, depois, a gravação do que aconteceu (devolve a linha com o texto gravado). */
  const banco = (pedido: any, aoGravar?: () => void) => {
    const textos: string[] = [];
    return {
      textos,
      db: {
        execute: async (q: any) => {
          const partes = JSON.stringify(q.queryChunks ?? []);
          if (partes.includes('update atendimento_chamado')) {
            aoGravar?.();
            const texto = (q.queryChunks as any[]).find((c) => typeof c === 'string' && c.startsWith('O cliente pediu'));
            textos.push(texto);
            return { rows: [{ id: 'c1', mensagem: texto }] };
          }
          return { rows: pedido ? [pedido] : [] };
        },
      } as any,
    };
  };
  const p = { id: 'p1', status: 'confirmado', tipo: 'entrega', canal: 'ifood', raw: {}, comandaId: 'v1' };

  it('a cozinha recebeu: o caso diz; a falha dela não derruba e o caso manda avisar', async () => {
    const falhas: string[] = [];
    const ok = banco(p);
    const recebidos: any[] = [];
    const cozinha = async (o: any): Promise<RecadoNaCozinha> => (recebidos.push(o), { onde: 'cozinha', jaEstava: false, papel: 'enviado' });
    const [linha] = await levarAsMudancasACozinha(ok.db, undefined, cozinha, 't', [caso()], (t) => void falhas.push(t));
    expect(linha.mensagem).toContain('A cozinha já foi avisada');
    expect(recebidos[0]).toMatchObject({ tenantId: 't', comandaId: 'v1', item: null, texto: 'sem picles' });
    const ruim = banco(p);
    const [outra] = await levarAsMudancasACozinha(ruim.db, undefined, async () => Promise.reject(new Error('caiu')), 't', [caso()], (t) => void falhas.push(t));
    expect(outra.mensagem).toContain('A cozinha NÃO foi avisada');
    expect(falhas).toEqual([expect.stringContaining('não chegou à cozinha')]);
  });
  it('a troca de itens passa direto: a cozinha só muda se a loja aceitar', async () => {
    const itens = caso({ tipo: 'itens' });
    expect(await levarAsMudancasACozinha({} as any, undefined, undefined, 't', [itens], () => undefined)).toEqual([itens]);
  });
  it('nem a gravação do que aconteceu derruba: o caso volta como nasceu', async () => {
    const falhas: string[] = [];
    const b = banco(p, () => {
      throw new Error('sem conexão');
    });
    const c = caso();
    const cozinha = async (): Promise<RecadoNaCozinha> => ({ onde: 'cozinha', jaEstava: false, papel: 'enviado' });
    expect(await levarAsMudancasACozinha(b.db, undefined, cozinha, 't', [c], (t) => void falhas.push(t))).toEqual([c]);
    expect(falhas).toEqual([expect.stringContaining('sem dizer se a cozinha foi avisada')]);
  });
});
