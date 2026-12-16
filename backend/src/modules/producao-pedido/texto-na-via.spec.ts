import { textoNaVia } from '../../common/texto-na-via';
import { perfilEfetivo } from '../delivery/cupom-perfis';
import { dadosDaViaDoDelivery } from '../delivery/via-do-delivery';
import { ProducaoPedidoService } from './producao-pedido.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TEXTO DO PEDIDO NÃO VIRA COMANDO DA IMPRESSORA (ERR-334). A impressora lê marcas no começo de cada linha
// (`edge/escpos.mjs`): "@GAVETA" sozinho numa linha ABRE A GAVETA DE DINHEIRO, "@QR:…" imprime um QR. Um pedido
// forjado no cardápio público (ou uma observação de canal) com "x" + quebra de linha + "@GAVETA" na referência abria a
// gaveta da loja na hora da impressão.
const linhaDeComando = (conteudo: string) => conteudo.split(/\r?\n/).filter((l) => l.trim() === '@GAVETA' || /^@QR:https?:\/\/mal/.test(l));

describe('texto do pedido na via impressa', () => {
  it('limpa: a quebra vira espaço, sem caractere de controle e sem "@" no começo', () => {
    expect(textoNaVia('Ana\n@GAVETA')).toBe('Ana @GAVETA');
    expect(textoNaVia('@GAVETA')).toBe('GAVETA');
    expect(textoNaVia('@@QR:http://mal.invalid')).toBe('QR:http://mal.invalid');
    expect(textoNaVia('sem\tcebola\u001b')).toBe('sem cebola');
    expect(textoNaVia('Rua A, 10')).toBe('Rua A, 10');
    expect(textoNaVia(null)).toBe('');
  });

  const servico = new ProducaoPedidoService({} as any, {} as any, {} as any);
  const itens = [{ quantidade: 1, descricao: 'Lanche Fictício', precoUnitario: 10, observacao: 'sem cebola\n@GAVETA' }];
  const pedido = {
    canal: 'cardapio',
    displayId: '7',
    numero: 3,
    tipo: 'entrega',
    clienteNome: 'Ana\n@GAVETA',
    clienteTelefone: '(00) 0000-0000',
    enderecoRua: 'Rua Fictícia',
    enderecoNumero: '10',
    enderecoBairro: 'Centro',
    enderecoReferencia: 'portão\n@QR:http://mal.invalid/pix',
    total: '10.00',
    formaPagamento: 'dinheiro',
    pago: false,
  };

  it('via do entregador: nome, referência e observação do item com "@GAVETA"/"@QR:" não viram comando', () => {
    const conteudo = servico.renderCupomPerfil(
      perfilEfetivo('entregador', null),
      dadosDaViaDoDelivery(pedido, itens, { qrData: 'https://exemplo.invalid/e/abc' }),
    );
    expect(linhaDeComando(conteudo)).toEqual([]);
    expect(conteudo).toContain('@QR:https://exemplo.invalid/e/abc'); // o QR do próprio Regem continua
    expect(conteudo).toContain('Ana @GAVETA'); // o texto aparece, como texto
  });

  it('via de produção (cozinha): o nome do cliente e a observação do item também', () => {
    const its = [{ quantidade: 1, descricao: 'Lanche Fictício', observacao: 'bem passado\n@GAVETA', escolhas: [] }];
    const ctx = { origem: 'delivery', canal: 'cardapio', displayId: '7', pedidoNumero: 3, cliente: 'Bia\n@GAVETA', senha: 1, senhaPrefixo: 'D' };
    const conteudo = (servico as any).renderTicket(ctx, its, 57, null) as string;
    expect(linhaDeComando(conteudo)).toEqual([]);
    expect(conteudo).toContain('Bia @GAVETA');
  });
});

// O PAPEL QUE NÃO É A NOTA diz isso em maiúsculas e com destaque (Ato Conjunto RFB/CGIBS nº 12/2026, art. 20). Antes saía
// "Este documento nao tem valor fiscal", em letra minúscula e sem negrito — e o perfil gravado pela loja podia escondê-lo.
describe('o papel que não é a nota', () => {
  const servico = new ProducaoPedidoService({} as any, {} as any, {} as any);
  const avisos = (conteudo: string) => conteudo.split('\n').filter((l) => /documento fiscal|valor fiscal/i.test(l));
  // A marca do negrito no começo da linha: `@`, o alinhamento (C/R), o B e o tamanho (S/D) — `renderCupomPerfil`.
  const EM_NEGRITO = /^@[CR]?B[SD0-9]* NÃO É DOCUMENTO FISCAL$/;
  const dados = { itens: [{ quantidade: 1, descricao: 'Lanche', precoUnitario: 10 }], totalGeral: 10, pagamento: 'Pix', fiscal: false };

  it('as vias do cliente (balcão, totem, delivery) dizem "NÃO É DOCUMENTO FISCAL" centralizado e em negrito', () => {
    for (const id of ['caixa', 'cliente_totem', 'entregador']) {
      const perfil = perfilEfetivo(id, null);
      expect(perfil.campos.find((c) => c.key === 'avisoFiscal')).toMatchObject({ visivel: true, negrito: true, fixo: true });
      const linhas = avisos(servico.renderCupomPerfil(perfil, dados));
      expect(linhas).toHaveLength(1);
      expect(linhas[0]).toMatch(EM_NEGRITO);
      expect(linhas[0].startsWith('@C')).toBe(true);
    }
  });

  it('o perfil gravado pela loja não esconde o aviso nem tira o negrito, e ele não divide a linha com outro campo', () => {
    // A loja gravou: o aviso escondido, sem negrito e "junto do de cima" (o total); o pagamento "junto do de cima" (o aviso).
    const gravado = {
      campos: [
        { key: 'totalGeral', visivel: true, negrito: false, alinhamento: 'esquerda' as const },
        { key: 'avisoFiscal', visivel: false, negrito: false, alinhamento: 'esquerda' as const, agrupado: true },
        { key: 'pagamento', visivel: true, negrito: false, alinhamento: 'esquerda' as const, agrupado: true },
      ],
    };
    const conteudo = servico.renderCupomPerfil(perfilEfetivo('caixa', gravado), dados);
    const linhas = avisos(conteudo);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatch(EM_NEGRITO);
    expect(conteudo).not.toContain('@LR'); // a linha agrupada sai sem estilo: o aviso fica na dele
    expect(conteudo).toContain('Pagamento: Pix');
  });

  it('a via do cliente sem perfil (o modelo antigo) também traz o aviso; a via da cozinha não', () => {
    const antiga = servico.renderViaCliente({ itens: [{ quantidade: 1, descricao: 'Lanche', precoUnitario: 10 }], total: 10 }, {}, null);
    expect(avisos(antiga)).toEqual(['@CB NÃO É DOCUMENTO FISCAL']);
    const cozinha = servico.renderCupomPerfil(perfilEfetivo('producao_balcao', null), { itens: dados.itens, senha: 3 });
    expect(avisos(cozinha)).toEqual([]);
  });
});
