import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { escolherProduto } from '../../whatsapp/foto-do-produto';
import {
  CardapioEmImagemService,
  GUARDAR_AS_ANTIGAS_MS,
  artigoDoExemplo,
  dicaDaFoto,
  folhasParaApagar,
  legendasDasFolhas,
  lerNomeDaFolha,
  nomeDaFolha,
} from './cardapio-em-imagem.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O serviço do cardápio em imagem (pedido do dono de 11/12/2026): desenha "uma vez só" — o mesmo conteúdo manda as mesmas
// imagens guardadas —, dois pedidos juntos esperam o mesmo desenho, "não li a pasta" desenha de novo sem apagar nada, as
// folhas de outro conteúdo saem só depois de 1 hora (pelo relógio do banco) e o servidor da loja não desenha.

const TENANT = '11111111-2222-3333-4444-555555555555';
const CFG = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const PASTA = `${TENANT}/cardapio-em-imagem/${CFG}`;
const AGORA = Date.parse('2026-12-11T15:00:00Z');

const menuCom = (n: number) => ({
  loja: { nome: 'Mister Burguer', subtitulo: '', temaConfig: { corPrimaria: '#E2A340' } },
  categorias: [{ id: 'c1', nome: 'Lanches' }],
  produtos: Array.from({ length: n }, (_, i) => ({ categoriaId: 'c1', nome: `X ${i + 1}`, descricao: 'Pão e carne', precoVenda: 20 + i })),
  robo: { prompt: 'segredo', mensagens: ['x'], ligado: true },
});

describe('cardápio em imagem — os nomes, a limpeza e as legendas', () => {
  it('o nome da folha leva a impressão, a folha e o total; outro nome não é folha', () => {
    expect(nomeDaFolha('fa3bfbca7a754dfe', 1, 2)).toBe('fa3bfbca7a754dfe-1-de-2.png');
    expect(lerNomeDaFolha('fa3bfbca7a754dfe-2-de-2.png')).toEqual({ impressao: 'fa3bfbca7a754dfe', i: 2, n: 2 });
    expect(lerNomeDaFolha('fa3bfbca7a754dfe-3-de-2.png')).toBeNull();
    expect(lerNomeDaFolha('foto.png')).toBeNull();
    expect(lerNomeDaFolha('../fa3bfbca7a754dfe-1-de-2.png')).toBeNull();
  });

  it('sai só a folha de OUTRO conteúdo gravada há mais de 1 hora; a de data desconhecida fica', () => {
    const atual = '0000000000000001';
    const velha = '0000000000000002';
    const guardadas = [
      { nome: nomeDaFolha(atual, 1, 1), gravadoEm: AGORA - 5 * GUARDAR_AS_ANTIGAS_MS },
      { nome: nomeDaFolha(velha, 1, 2), gravadoEm: AGORA - GUARDAR_AS_ANTIGAS_MS - 1 },
      { nome: nomeDaFolha(velha, 2, 2), gravadoEm: AGORA - GUARDAR_AS_ANTIGAS_MS + 60_000 },
      { nome: nomeDaFolha(velha, 1, 1), gravadoEm: null },
      { nome: 'outra-coisa.png', gravadoEm: AGORA - 10 * GUARDAR_AS_ANTIGAS_MS },
    ];
    expect(folhasParaApagar(guardadas, atual, AGORA)).toEqual([nomeDaFolha(velha, 1, 2), 'outra-coisa.png']);
  });

  it('as legendas: "(1 de 2)" em cada folha; a última com o link e, no enorme, quantos não couberam', () => {
    expect(legendasDasFolhas('Mister Burguer', 1, 'https://x/c/t', 0)).toEqual(['Cardápio · Mister Burguer\nCom as fotos: https://x/c/t']);
    expect(legendasDasFolhas('Mister Burguer', 2, 'https://x/c/t', 0)).toEqual([
      'Cardápio · Mister Burguer (1 de 2)',
      'Cardápio · Mister Burguer (2 de 2)\nCom as fotos: https://x/c/t',
    ]);
    expect(legendasDasFolhas('', 3, '', 1)[2]).toBe('Cardápio (3 de 3)\n1 item não coube nas imagens: está no link.');
    expect(legendasDasFolhas('L', 3, 'https://x', 12)[2]).toBe('Cardápio · L (3 de 3)\n12 itens não couberam nas imagens: estão no link.\nCom as fotos: https://x');
  });

  it('o aviso da foto vai por último, só na última folha', () => {
    expect(legendasDasFolhas('L', 2, 'https://x', 0, '📷 dica')).toEqual(['Cardápio · L (1 de 2)', 'Cardápio · L (2 de 2)\nCom as fotos: https://x\n📷 dica']);
    expect(legendasDasFolhas('L', 1, 'https://x', 0, null)).toEqual(['Cardápio · L\nCom as fotos: https://x']);
    // A frase do asterisco fecha a última, e só quando o cardápio tem algum prato cru ou mal passado.
    expect(legendasDasFolhas('L', 2, 'https://x', 0, '📷 dica', 'A frase da regra.')).toEqual(['Cardápio · L (1 de 2)', 'Cardápio · L (2 de 2)\nCom as fotos: https://x\n📷 dica\n* A frase da regra.']);
    expect(legendasDasFolhas('L', 1, 'https://x', 0, null, undefined)).toEqual(['Cardápio · L\nCom as fotos: https://x']);
  });
});

// O aviso da foto do produto (pedido do dono de 11/12/2026: "se quiser ver a foto de algum produto, só dizer o nome e pedir,
// ex. 'Me envia a foto do trio 08'"): só com o atendente ligado e um produto com foto que o pedido acha pelo nome.
describe('cardápio em imagem — o aviso da foto do produto', () => {
  const FOTO = 'https://s/produto.jpg';
  const menu = (produtos: any[], robo: any = { ativo: true }) => ({
    loja: { nome: 'Mister Burguer' },
    categorias: [
      { id: 'c2', nome: 'Trios' },
      { id: 'c1', nome: 'Lanches' },
    ],
    produtos,
    robo,
  });
  const p = (id: string, categoriaId: string, nome: string, o: any = {}) => ({ id, categoriaId, nome, precoVenda: 20, ...o });

  it('"do", "da" ou "de" pela primeira palavra do nome', () => {
    expect(artigoDoExemplo('Trio 08')).toBe('do');
    expect(artigoDoExemplo('X-Bacon')).toBe('do');
    expect(artigoDoExemplo('Açaí 500 ml')).toBe('do');
    expect(artigoDoExemplo('Batata frita')).toBe('da');
    expect(artigoDoExemplo('PORÇÃO de calabresa')).toBe('da');
    expect(artigoDoExemplo('Guaraná lata')).toBe('de');
    expect(artigoDoExemplo('')).toBe('de');
  });

  it('o exemplo é o 1º produto com foto e à venda, na ordem da folha; o nome comprido ou vazio fica de fora', () => {
    const produtos = [
      p('l1', 'c1', 'X-Bacon', { imagemRef: FOTO }),
      p('t1', 'c2', 'Trio 07'),
      p('t2', 'c2', 'Trio 06', { imagemRef: FOTO, esgotado: true }),
      p('t3', 'c2', 'Trio com dois hambúrgueres e batata grande', { imagemRef: FOTO }),
      p('t4', 'c2', '🍔', { imagemRef: FOTO }),
      p('t5', 'c2', 'Trio 05', { imagemRef: '   ' }),
      p('t6', 'c2', 'Trio 08', { imagemRef: FOTO }),
    ];
    expect(dicaDaFoto(menu(produtos))).toBe('📷 Quer ver a foto de algum produto? É só pedir pelo nome, por exemplo: "Me envia a foto do Trio 08".');
    // Sem os trios com foto, vale o lanche (a categoria seguinte).
    expect(dicaDaFoto(menu(produtos.slice(0, 6)))).toBe('📷 Quer ver a foto de algum produto? É só pedir pelo nome, por exemplo: "Me envia a foto do X-Bacon".');
    // O de categoria desconhecida vem depois das categorias.
    expect(dicaDaFoto(menu([p('s1', 'outra', 'Batata frita', { imagemRef: FOTO }), p('l1', 'c1', 'Lanche 1')]))).toContain('"Me envia a foto da Batata frita"');
  });

  it('sem o aviso: o atendente desligado, nenhum produto com foto, ou o exemplo que o pedido não acha sozinho', () => {
    const comFoto = [p('t6', 'c2', 'Trio 08', { imagemRef: FOTO })];
    expect(dicaDaFoto(menu(comFoto, { ativo: false }))).toBeNull();
    expect(dicaDaFoto({ ...menu(comFoto), robo: undefined })).toBeNull();
    expect(dicaDaFoto({ ...menu(comFoto), robo: { ligado: true } })).toBeNull();
    expect(dicaDaFoto(menu([p('t1', 'c2', 'Trio 07'), p('l1', 'c1', 'X-Bacon')]))).toBeNull();
    // Um produto chamado "Foto" casa com a própria frase do exemplo: o pedido acharia dois produtos — nenhum exemplo serve.
    expect(dicaDaFoto(menu([...comFoto, p('f1', 'c1', 'Foto')]))).toBeNull();
  });

  it('o exemplo do aviso, pedido do jeito que está escrito, acha esse produto e manda a foto dele (`escolherProduto`)', () => {
    const produtos = [p('t7', 'c2', 'Trio 07', { imagemRef: FOTO }), p('n7', 'c1', 'Número 07', { imagemRef: FOTO }), p('t8', 'c2', 'Trio 08', { imagemRef: FOTO })];
    const dica = dicaDaFoto(menu(produtos))!;
    const pedido = /"([^"]+)"/.exec(dica)![1];
    expect(pedido).toBe('Me envia a foto do Trio 07');
    const escolha = escolherProduto({
      idDoLink: null,
      produtos: produtos.map((x) => ({ id: x.id, nome: x.nome, imagem: x.imagemRef })),
      pergunta: pedido,
      resposta: 'Aqui está!',
      linkDeProduto: false,
    });
    expect(escolha).toMatchObject({ ids: ['t7'], motivo: 'foto_pedida' });
  });
});

describe('CardapioEmImagemService.imagens', () => {
  const edgeAntes = process.env.EDGE_MODE;
  afterAll(() => {
    if (edgeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeAntes;
  });
  beforeEach(() => {
    delete process.env.EDGE_MODE;
  });

  /** O banco falso: a escolha do cardápio e o relógio. */
  const banco = (cfg: any = { id: CFG, token: 'tok' }) => {
    const consultas: string[] = [];
    return {
      consultas,
      execute: async (q: any) => {
        const texto = JSON.stringify(q?.queryChunks ?? '');
        consultas.push(texto);
        if (texto.includes('cardapio_config')) return { rows: cfg ? [cfg] : [] };
        if (texto.includes('extract(epoch from now())')) return { rows: [{ agora: AGORA / 1000 }] };
        throw new Error(`consulta inesperada: ${texto.slice(0, 80)}`);
      },
    };
  };

  const midiaFalsa = (guardadas: { nome: string; gravadoEm: number | null }[] | Error = []) => {
    const chamadas: any[] = [];
    return {
      chamadas,
      urlNaPasta: (pasta: string, arq: string) => `https://s/${pasta}/${arq}`,
      listarPasta: async (pasta: string) => {
        chamadas.push(['listar', pasta]);
        if (guardadas instanceof Error) throw guardadas;
        return guardadas;
      },
      subirNaPasta: async (pasta: string, arq: string, png: Buffer) => {
        chamadas.push(['subir', pasta, arq, png.subarray(1, 4).toString()]);
        return `https://s/${pasta}/${arq}`;
      },
      apagarDaPasta: async (pasta: string, nomes: string[]) => {
        chamadas.push(['apagar', pasta, nomes]);
      },
    };
  };

  const cardapioFalso = (n = 10) => {
    const pedidos: string[] = [];
    return {
      pedidos,
      linkDoCardapio: (token: string) => `https://app.dmsregem.com/c/${token}`,
      menu: async (token: string) => {
        pedidos.push(token);
        return menuCom(n);
      },
    };
  };

  const montar = (o: { db?: any; cardapio?: any; midia?: any } = {}) => {
    const db = o.db ?? banco();
    const cardapio = o.cardapio ?? cardapioFalso();
    const midia = o.midia ?? midiaFalsa();
    return { svc: new CardapioEmImagemService(db as any, cardapio as any, midia as any), db, cardapio, midia };
  };

  it('primeira vez: desenha, sobe cada folha com o nome da impressão e devolve as legendas', async () => {
    const { svc, midia, cardapio } = montar({ cardapio: cardapioFalso(70) });
    const r = await svc.imagens(TENANT);
    expect(cardapio.pedidos).toEqual(['tok']);
    expect(r.itens).toBe(70);
    expect(r.fora).toBe(0);
    expect(r.urls).toHaveLength(2);
    const subidas = midia.chamadas.filter((c: any[]) => c[0] === 'subir');
    expect(subidas.map((c: any[]) => c[3])).toEqual(['PNG', 'PNG']);
    expect(subidas.map((c: any[]) => c[1])).toEqual([PASTA, PASTA]);
    expect(subidas[0][2]).toMatch(/^[0-9a-f]{16}-1-de-2\.png$/);
    expect(r.urls[1]).toBe(`https://s/${PASTA}/${subidas[1][2]}`);
    expect(r.legendas).toEqual(['Cardápio · Mister Burguer (1 de 2)', 'Cardápio · Mister Burguer (2 de 2)\nCom as fotos: https://app.dmsregem.com/c/tok']);
    // Pasta vazia: nada a apagar.
    expect(midia.chamadas.some((c: any[]) => c[0] === 'apagar')).toBe(false);
  }, 30_000);

  it('com o atendente ligado e um produto com foto, a última legenda avisa que dá para pedir a foto pelo nome', async () => {
    const comRobo = (ativo: boolean) => {
      const menu: any = menuCom(3);
      menu.robo = { ...menu.robo, ativo };
      menu.produtos[1] = { ...menu.produtos[1], id: 'p2', nome: 'X-Bacon', imagemRef: 'https://s/x2.jpg' };
      return { ...cardapioFalso(), menu: async () => menu };
    };
    const r = await montar({ cardapio: comRobo(true) }).svc.imagens(TENANT);
    expect(r.legendas).toEqual([
      'Cardápio · Mister Burguer\nCom as fotos: https://app.dmsregem.com/c/tok\n📷 Quer ver a foto de algum produto? É só pedir pelo nome, por exemplo: "Me envia a foto do X-Bacon".',
    ]);
    // Atendente desligado: sem o aviso. O aviso não entra no desenho — as imagens são as mesmas.
    const desligado = await montar({ cardapio: comRobo(false) }).svc.imagens(TENANT);
    expect(desligado.legendas).toEqual(['Cardápio · Mister Burguer\nCom as fotos: https://app.dmsregem.com/c/tok']);
    expect(r.urls).toEqual(desligado.urls);
  }, 30_000);

  it('o mesmo conteúdo já guardado: manda as mesmas imagens, sem desenhar de novo', async () => {
    const primeira = montar();
    const r1 = await primeira.svc.imagens(TENANT);
    const nome = r1.urls[0].split('/').pop()!;
    const { svc, midia } = montar({ midia: midiaFalsa([{ nome, gravadoEm: AGORA - 3 * GUARDAR_AS_ANTIGAS_MS }]) });
    const r2 = await svc.imagens(TENANT);
    expect(r2.urls).toEqual(r1.urls);
    expect(midia.chamadas.filter((c: any[]) => c[0] !== 'listar')).toEqual([]);
  }, 30_000);

  it('dois pedidos juntos esperam o mesmo desenho (sobe uma vez só)', async () => {
    const { svc, midia } = montar();
    const [a, b] = await Promise.all([svc.imagens(TENANT), svc.imagens(TENANT)]);
    expect(a.urls).toEqual(b.urls);
    expect(midia.chamadas.filter((c: any[]) => c[0] === 'subir')).toHaveLength(1);
  }, 30_000);

  it('o cardápio mudou: desenha o novo e apaga só o de outro conteúdo com mais de 1 hora, pelo relógio do banco', async () => {
    const velha = '0123456789abcdef';
    const guardadas = [
      { nome: nomeDaFolha(velha, 1, 1), gravadoEm: AGORA - 2 * GUARDAR_AS_ANTIGAS_MS },
      { nome: nomeDaFolha('fedcba9876543210', 1, 1), gravadoEm: AGORA - 60_000 },
    ];
    const { svc, midia, db } = montar({ midia: midiaFalsa(guardadas) });
    await svc.imagens(TENANT);
    expect(midia.chamadas.filter((c: any[]) => c[0] === 'subir')).toHaveLength(1);
    expect(midia.chamadas.find((c: any[]) => c[0] === 'apagar')).toEqual(['apagar', PASTA, [nomeDaFolha(velha, 1, 1)]]);
    expect(db.consultas.some((q: string) => q.includes('extract(epoch from now())'))).toBe(true);
  }, 30_000);

  it('não deu para ler a pasta: desenha de novo e não apaga nada', async () => {
    const { svc, midia } = montar({ midia: midiaFalsa(new Error('rede caiu')) });
    const r = await svc.imagens(TENANT);
    expect(r.urls).toHaveLength(1);
    expect(midia.chamadas.some((c: any[]) => c[0] === 'apagar')).toBe(false);
  }, 30_000);

  it('a limpeza que falha não derruba o envio (as folhas novas já subiram)', async () => {
    const midia = midiaFalsa([{ nome: nomeDaFolha('0123456789abcdef', 1, 1), gravadoEm: AGORA - 2 * GUARDAR_AS_ANTIGAS_MS }]);
    midia.apagarDaPasta = async () => {
      throw new Error('403');
    };
    const { svc } = montar({ midia });
    await expect(svc.imagens(TENANT)).resolves.toMatchObject({ itens: 10 });
  }, 30_000);

  it('recusas: servidor da loja, cardápio de id inválido, sem cardápio, cardápio sem itens', async () => {
    process.env.EDGE_MODE = 'true';
    await expect(montar().svc.imagens(TENANT)).rejects.toBeInstanceOf(ServiceUnavailableException);
    delete process.env.EDGE_MODE;
    await expect(montar().svc.imagens(TENANT, "x' or 1=1")).rejects.toBeInstanceOf(BadRequestException);
    await expect(montar({ db: banco(null) }).svc.imagens(TENANT)).rejects.toBeInstanceOf(NotFoundException);
    await expect(montar({ cardapio: cardapioFalso(0) }).svc.imagens(TENANT)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('o cardápio escolhido vai na consulta (conferido na empresa)', async () => {
    const { svc, db } = montar();
    await svc.imagens(TENANT, CFG);
    const q = db.consultas.find((c: string) => c.includes('cardapio_config'))!;
    expect(q).toContain(TENANT);
    expect(q).toContain(CFG);
  }, 30_000);
});
