import {
  APLICATIVOS_DO_CLIQUE,
  CUSTO_TRAVADO,
  PERMISSAO_NA_TELA,
  cnpjComMascara,
  conferirPedido,
  ehOutraEmpresa,
  emissorDoRegem,
  formatoDoPedido,
  fraseDaSenhaErrada,
  fraseDaTrava,
  gerarPedido,
  hashDoPedido,
  lerConfigClique,
  minutosDaTrava,
  naOrdemDoCatalogo,
  raizDoCnpj,
} from './autorizacao-clique.regras';
import { montarTela, textoGuardado, type EntradaDaTela } from './autorizacao-clique.tela';
import { clienteAutorizacao, voltasDoClique } from './autorizacao-loja';
import { FRASES_DO_PARCEIRO } from './parceiros.regras';

// A AUTORIZAÇÃO POR CLIQUE (Hub DMS, F3, parte C) — as regras puras e a tela montada no servidor, com os textos que o
// dono aprovou em 21/10/2026 (C-5). Dados fictícios: os CNPJs têm dígito verificador inválido de propósito.

const LIAME = APLICATIVOS_DO_CLIQUE.liame;
const VOLTA = 'https://api.liame.exemplo/v1/oauth/callback';
const CLIENT = 'aplicativo-liame-de-teste';

const pedidoCerto = (mudar: Record<string, unknown> = {}) => ({
  response_type: 'code',
  redirect_uri: VOLTA,
  scope: 'cupons.ler pedidos.ler custos.ler clientes.telefone.ler',
  state: 'estado-do-liame-1234567890',
  code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  code_challenge_method: 'S256',
  conta_nome: 'Brasa Burger',
  conta_cnpj: '11.222.333/0001-00',
  conta_email: 'Paulo@BrasaBurger.Exemplo',
  ...mudar,
});

describe('autorização por clique — o número do pedido', () => {
  it('tem a forma da RFC 9126 com o prefixo do Regem e 43 caracteres; só o resumo é guardado', () => {
    const { numero, hash } = gerarPedido();
    expect(numero).toMatch(/^urn:ietf:params:oauth:request_uri:rgm_[A-Za-z0-9_-]{43}$/);
    expect(formatoDoPedido(numero)).toBe(true);
    expect(hash).toBe(hashDoPedido(numero));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(gerarPedido().numero).not.toBe(numero);
    for (const torto of ['', 'urn:ietf:params:oauth:request_uri:rct_' + 'a'.repeat(43), `${numero}x`, 42, null]) {
      expect(formatoDoPedido(torto)).toBe(false);
    }
  });
});

describe('autorização por clique — o pedido do aplicativo', () => {
  it('o pedido certo sai com as permissões separadas, na ordem do catálogo, e a conta que pede limpa', () => {
    const r = conferirPedido(pedidoCerto(), LIAME, CLIENT, [VOLTA]);
    expect(r).toEqual({
      redirectUri: VOLTA,
      necessarias: ['pedidos.ler', 'cupons.ler'],
      opcionais: ['clientes.telefone.ler', 'custos.ler'],
      state: 'estado-do-liame-1234567890',
      desafio: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      contaQuePede: { nome: 'Brasa Burger', cnpj: '11222333000100', email: 'paulo@brasaburger.exemplo', marca: null },
    });
  });

  it('o CNPJ com letras (o alfanumérico, AG0 C4) passa, guardado sem a pontuação e em maiúscula', () => {
    // O exemplo oficial da Receita Federal (12.ABC.345/01DE-35), também escrito em minúscula.
    expect(conferirPedido(pedidoCerto({ conta_cnpj: '12.abc.345/01de-35' }), LIAME, CLIENT, [VOLTA])).toMatchObject({
      contaQuePede: { cnpj: '12ABC34501DE35' },
    });
  });

  it('o client_id, quando vem, tem de ser o do token; a marca vai junto', () => {
    expect(conferirPedido(pedidoCerto({ client_id: CLIENT, conta_marca: 'Brasa' }), LIAME, CLIENT, [VOLTA])).toMatchObject({
      contaQuePede: { marca: 'Brasa' },
    });
  });

  it.each([
    ['response_type errado', { response_type: 'token' }, 'response_type precisa ser "code".'],
    ['client_id de outro aplicativo', { client_id: 'outro-aplicativo' }, 'client_id não é o do token do DMS ID que fez o pedido.'],
    ['endereço de volta fora da lista', { redirect_uri: 'https://ataque.exemplo/cb' }, 'redirect_uri não é um endereço de volta cadastrado para este aplicativo.'],
    ['endereço de volta com caminho a mais', { redirect_uri: `${VOLTA}/x` }, 'redirect_uri não é um endereço de volta cadastrado para este aplicativo.'],
    ['sem permissão', { scope: '  ' }, 'scope precisa trazer ao menos uma permissão.'],
    ['permissão repetida', { scope: 'pedidos.ler pedidos.ler' }, 'scope tem permissão repetida.'],
    ['permissão que o Liame não pede pelo clique', { scope: 'pedidos.ler clientes.ler' }, 'A permissão "clientes.ler" não pode ser pedida por este aplicativo na autorização por clique.'],
    ['state curto', { state: 'curto' }, 'state precisa ter de 16 a 200 caracteres visíveis.'],
    ['state com espaço', { state: 'estado com espaco 123456' }, 'state precisa ter de 16 a 200 caracteres visíveis.'],
    ['PKCE plain', { code_challenge_method: 'plain' }, 'code_challenge_method precisa ser "S256".'],
    ['desafio torto', { code_challenge: 'curto' }, 'code_challenge precisa ser o SHA-256 do verificador, em base64url (43 caracteres).'],
    ['conta sem nome', { conta_nome: ' ' }, 'conta_nome precisa ter de 1 a 120 caracteres.'],
    ['nome comprido', { conta_nome: 'n'.repeat(121) }, 'conta_nome precisa ter de 1 a 120 caracteres.'],
    ['CNPJ torto', { conta_cnpj: '11.222.333/0001' }, 'conta_cnpj precisa ter as 14 posições do CNPJ — números, ou letras e números no CNPJ alfanumérico (ou ficar vazio).'],
    ['CNPJ com letra no dígito verificador', { conta_cnpj: '12.ABC.345/01DE-3A' }, 'conta_cnpj precisa ter as 14 posições do CNPJ — números, ou letras e números no CNPJ alfanumérico (ou ficar vazio).'],
    ['e-mail torto', { conta_email: 'paulo-sem-arroba' }, 'conta_email precisa ser um e-mail.'],
    ['marca comprida', { conta_marca: 'm'.repeat(121) }, 'conta_marca pode ter até 120 caracteres.'],
  ])('recusa %s com a frase do campo', (_nome, mudar, erro) => {
    expect(conferirPedido(pedidoCerto(mudar), LIAME, CLIENT, [VOLTA])).toEqual({ erro });
  });
});

describe('autorização por clique — a mesma empresa (C-3: a raiz do CNPJ)', () => {
  it('matriz e filial são a mesma empresa; outra raiz ou sem CNPJ é outra', () => {
    expect(raizDoCnpj('11.222.333/0002-00')).toBe('11222333');
    expect(raizDoCnpj('11222333')).toBe('');
    expect(ehOutraEmpresa('11222333000200', '11.222.333/0001-00')).toBe(false);
    expect(ehOutraEmpresa('44555666000100', '11222333000100')).toBe(true);
    expect(ehOutraEmpresa(null, '11222333000100')).toBe(true);
    expect(ehOutraEmpresa('11222333000100', null)).toBe(true);
    expect(ehOutraEmpresa(null, null)).toBe(true); // ninguém com CNPJ: não dá para dizer que é a mesma
    // O CNPJ com letras: a raiz são as 8 primeiras posições, também com letras; maiúscula e minúscula são a mesma empresa.
    expect(raizDoCnpj('12.ABC.345/01DE-35')).toBe('12ABC345');
    expect(ehOutraEmpresa('12ABC34501DE35', '12.abc.345/0002-00')).toBe(false);
    expect(ehOutraEmpresa('12ABC34501DE35', '12ABD34501DE35')).toBe(true);
  });

  it('o CNPJ sai com a máscara', () => {
    expect(cnpjComMascara('11222333000100')).toBe('11.222.333/0001-00');
    expect(cnpjComMascara('12abc34501de35')).toBe('12.ABC.345/01DE-35');
    expect(cnpjComMascara(null)).toBeNull();
    expect(cnpjComMascara(' 123 ')).toBe('123');
  });
});

describe('autorização por clique — a senha e a configuração', () => {
  it('a senha errada diz quantas faltam; na quarta, "mais uma"; a trava diz os minutos', () => {
    expect(fraseDaSenhaErrada(1)).toBe('Senha incorreta. Nada foi autorizado. Mais 4 senhas erradas travam a autorização por 15 minutos.');
    expect(fraseDaSenhaErrada(4)).toBe('Senha incorreta. Nada foi autorizado. Mais uma senha errada trava a autorização por 15 minutos.');
    expect(fraseDaTrava(1)).toBe('A autorização está travada por 1 minuto: foram cinco senhas erradas seguidas. Nada foi liberado.');
    expect(fraseDaTrava(15)).toContain('por 15 minutos');
    expect(minutosDaTrava(new Date(1_000_000 + 61_000), 1_000_000)).toBe(2);
    expect(minutosDaTrava(new Date(999_000), 1_000_000)).toBe(1);
  });

  it('a chave liga só com a empresa e o CNPJ da DMS; torta fica desligada com o motivo', () => {
    expect(lerConfigClique({})).toMatchObject({ ligada: false, motivo: null });
    expect(lerConfigClique({ AUTORIZACAO_POR_CLIQUE: 'true', AUTORIZACAO_DMS_RAZAO_SOCIAL: 'DMS Exemplo', AUTORIZACAO_DMS_CNPJ: '33.444.555/0001-00' })).toEqual({
      ligada: true,
      empresa: 'DMS Exemplo',
      cnpj: '33444555000100',
      motivo: null,
    });
    expect(lerConfigClique({ AUTORIZACAO_POR_CLIQUE: 'true', AUTORIZACAO_DMS_RAZAO_SOCIAL: 'D', AUTORIZACAO_DMS_CNPJ: '33444555000100' }).ligada).toBe(false);
    expect(lerConfigClique({ AUTORIZACAO_POR_CLIQUE: 'true', AUTORIZACAO_DMS_RAZAO_SOCIAL: 'DMS Exemplo', AUTORIZACAO_DMS_CNPJ: '123' })).toMatchObject({
      ligada: false,
      motivo: 'AUTORIZACAO_DMS_CNPJ precisa ter as 14 posições do CNPJ',
    });
    expect(lerConfigClique({ AUTORIZACAO_POR_CLIQUE: 'true', AUTORIZACAO_DMS_RAZAO_SOCIAL: 'DMS Exemplo', AUTORIZACAO_DMS_CNPJ: '12.abc.345/01de-35' })).toEqual({
      ligada: true,
      empresa: 'DMS Exemplo',
      cnpj: '12ABC34501DE35',
      motivo: null,
    });
    expect(lerConfigClique({ AUTORIZACAO_POR_CLIQUE: 'sim', AUTORIZACAO_DMS_RAZAO_SOCIAL: 'DMS Exemplo', AUTORIZACAO_DMS_CNPJ: '33444555000100' }).ligada).toBe(false);
  });

  it('o iss é a origem da API do Regem, sem caminho', () => {
    expect(emissorDoRegem('https://api.regem.exemplo/api/v1/integracao')).toBe('https://api.regem.exemplo');
  });

  it('as permissões saem na ordem do catálogo do Regem', () => {
    expect(naOrdemDoCatalogo(['cupons.criar', 'pedidos.ler', 'x', 'custos.ler'])).toEqual(['pedidos.ler', 'custos.ler', 'cupons.criar']);
  });
});

describe('autorização por clique — a tela', () => {
  const entrada = (mudar: Partial<EntradaDaTela> = {}): EntradaDaTela => ({
    cliente: 'liame',
    app: LIAME,
    dms: { empresa: 'DMS Exemplo Ltda', cnpj: '33444555000100' },
    pedido: {
      redirectUri: VOLTA,
      necessarias: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler'],
      opcionais: ['custos.ler', 'cupons.criar', 'clientes.telefone.ler'],
      contaQuePede: { nome: 'Brasa Burger', cnpj: '11222333000100', email: 'paulo@brasaburger.exemplo', marca: null },
    },
    empresa: { nome: 'Brasa Burger', cnpj: '11222333000100' },
    lojas: [
      { id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] },
      { id: 'loja-praia', nome: 'Brasa Praia', tipo: 'filial', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] },
    ],
    verFinanceiro: true,
    ...mudar,
  });

  it('a tela comum: título e abertura aprovados, nenhuma loja marcada com duas (C-2), opcionais e dado pessoal à parte', () => {
    const t = montarTela(entrada());
    expect(t.versao).toBe(3);
    expect(t.modo).toBe('nova');
    expect(t.titulo).toBe('O Liame quer ler as vendas das suas lojas');
    expect(t.abertura).toBe(
      'O Liame mede quais anúncios viraram pedido no caixa. Ele só lê o que estiver listado aqui; não muda pedido, preço nem cardápio. Você veio de app.agencialiame.com e volta para lá ao terminar.',
    );
    expect(t.lojas.map((l) => [l.nome, l.tipo, l.marcada])).toEqual([['Brasa Centro', 'Matriz', false], ['Brasa Praia', 'Filial', false]]);
    expect(t.ajudaLojas).toBe('Marque as lojas que o Liame vai ler. Cada uma ganha a própria ligação.');
    expect(t.necessarias.map((p) => p.id)).toEqual(['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler']);
    expect(t.opcionais.map((p) => [p.id, p.disponivel, p.opcional])).toEqual([['custos.ler', true, true], ['cupons.criar', true, true]]);
    expect(t.dadosDosClientes).toEqual([expect.objectContaining({ id: 'clientes.telefone.ler', dadoPessoal: true, opcional: true })]);
    expect(t.necessarias[0]).toMatchObject({ rotulo: 'Pedidos', motivo: 'Para saber qual anúncio ou link trouxe cada venda.', semEla: null });
    expect(t.aplicativo).toMatchObject({ selo: 'Produto da DMS', empresa: 'DMS Exemplo Ltda', cnpj: '33.444.555/0001-00' });
    expect(t.aplicativo.detalhes).toContain('o endereço de volta (api.liame.exemplo)');
    expect(t.contaQuePede).toEqual({ nome: 'Brasa Burger', cnpj: '11.222.333/0001-00', email: 'paulo@brasaburger.exemplo', marca: null, outraEmpresa: false });
    expect(t.confirmacao).toBeNull();
    expect(t.naoPode.map((n) => n.rotulo)).toEqual([
      'Mudar pedido, preço ou cardápio',
      'Mexer nos cupons da loja',
      'Ver quem é o cliente',
      'Ver o resto da operação',
      'Falar pelo Mister',
      'Entrar no seu Regem',
    ]);
    expect(t.naoPode[0].frase).toBe('A integração não tem nenhuma rota que mude a venda ou o cardápio. O resumo do marketing só fica guardado para o Mister.');
    expect(t.naoPode.find((n) => n.rotulo === 'Falar pelo Mister')?.frase).toBe(
      'Quem escreve ao presidente é o Mister do Regem, com os números do resumo. O Liame não manda mensagem pelo número do Mister.',
    );
    // O pedido sem o resumo do marketing: nenhum grupo "envia" e a abertura de sempre.
    expect(t.envia).toEqual([]);
    expect(t.rodape).toBe('Fica registrado: quem autorizou, quando, este texto (versão 3), as lojas e o que foi liberado. Os presidentes da empresa recebem um e-mail.');
    expect(t.botoes).toEqual({ autorizar: 'Autorizar', cancelar: 'Cancelar' });
  });

  it('com uma loja só, ela já vem marcada e o título fala da sua loja', () => {
    const t = montarTela(entrada({ lojas: [entrada().lojas[0]] }));
    expect(t.lojas[0].marcada).toBe(true);
    expect(t.titulo).toBe('O Liame quer ler as vendas da sua loja');
    expect(t.ajudaLojas).toBeNull();
  });

  it('sem "Ver valores em R$", a chave do custo vem travada com o texto da trava', () => {
    const custo = montarTela(entrada({ verFinanceiro: false })).opcionais[0];
    expect(custo).toMatchObject({ id: 'custos.ler', disponivel: false, trava: CUSTO_TRAVADO });
  });

  it('a conta de outra empresa pede a confirmação com o nome e o CNPJ dela', () => {
    const t = montarTela(entrada({ pedido: { ...entrada().pedido, contaQuePede: { nome: 'Agência Vitrine', cnpj: '44555666000100', email: 'ana@vitrine.exemplo', marca: 'Brasa Burger' } } }));
    expect(t.contaQuePede.outraEmpresa).toBe(true);
    expect(t.confirmacao).toEqual({
      titulo: 'A conta que pede é de outra empresa',
      texto: 'A Agência Vitrine (CNPJ 44.555.666/0001-00) vai ver, pelo Liame, os dados das lojas marcadas listados aqui. Continue só se você contratou essa empresa.',
      rotulo: 'Contratei a Agência Vitrine e quero ligar a conta dela às lojas marcadas',
    });
  });

  it('a loja já conectada que ganha o telefone: o modo "pede mais", com o que já foi liberado', () => {
    const desde = new Date('2026-09-30T15:00:00Z');
    const t = montarTela(
      entrada({
        lojas: [{ id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: desde, jaLiberado: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler', 'custos.ler'] }],
        pedido: { ...entrada().pedido, opcionais: ['custos.ler', 'clientes.telefone.ler'] },
      }),
    );
    expect(t.modo).toBe('mais');
    expect(t.titulo).toBe('O Liame pede mais uma permissão');
    expect(t.abertura).toBe(
      'O Liame já lê a Brasa Centro desde 30/09/2026 e agora pede também o telefone do cliente no pedido. Se você disser não, ele continua com o que já tinha.',
    );
    expect(t.novas.map((p) => [p.id, p.opcional, p.naFrase])).toEqual([['clientes.telefone.ler', true, 'o telefone do cliente']]);
    expect(t.jaLiberado?.permissoes.map((p) => p.rotulo)).toEqual(['Pedidos', 'Custo dos itens', 'Aviso de cliente anonimizado', 'Cupons', 'Usos dos cupons']);
    expect(t.necessarias).toEqual([]);
    expect(t.lojas[0].nota).toBe('O que já foi liberado continua valendo. Autorizar soma o que está em “O que muda”.');
    expect(t.botoes).toEqual({ autorizar: 'Liberar o telefone', cancelar: 'Agora não' });
  });

  it('uma loja conectada e outra não: a tela comum, com a conectada marcada como tal', () => {
    const t = montarTela(
      entrada({
        lojas: [
          { ...entrada().lojas[0], conectadaDesde: new Date('2026-09-30T15:00:00Z'), jaLiberado: ['pedidos.ler'] },
          entrada().lojas[1],
        ],
      }),
    );
    expect(t.modo).toBe('nova');
    expect(t.lojas[0]).toMatchObject({ conectadaDesde: '2026-09-30T15:00:00.000Z', nota: 'O que já foi liberado continua valendo.' });
    expect(t.lojas[1].nota).toBeNull();
  });

  it('o texto guardado é a tela com a decisão: as lojas marcadas, as opcionais ligadas e a confirmação', () => {
    const t = montarTela(entrada());
    const g = textoGuardado(t, { lojas: ['loja-praia'], ligadas: ['cupons.criar'], confirmouOutraEmpresa: false });
    expect(g.lojas.map((l) => l.marcada)).toEqual([false, true]);
    expect(g.opcionais.map((o) => [o.id, o.ligada])).toEqual([['custos.ler', false], ['cupons.criar', true]]);
    expect(g.dadosDosClientes.map((o) => o.ligada)).toEqual([false]);
    expect(g.confirmouOutraEmpresa).toBeNull();
    expect(g.titulo).toBe(t.titulo);
  });

  // PC11a (P49, D-PC-40 e D-PC-41): o resumo do marketing, a única permissão do clique do Liame que grava um resumo no Regem.
  describe('o resumo do marketing (PC11a)', () => {
    const comResumo = (mudar: Partial<EntradaDaTela> = {}) =>
      entrada({ pedido: { ...entrada().pedido, opcionais: ['custos.ler', 'cupons.criar', 'clientes.telefone.ler', 'marketing.resumo.enviar'] }, ...mudar });

    it('o Liame pode pedir pelo clique; opcional; nenhum outro aplicativo o pede', () => {
      expect(LIAME.opcionais).toContain('marketing.resumo.enviar');
      expect(LIAME.necessarias).not.toContain('marketing.resumo.enviar');
      const pedido = conferirPedido(pedidoCerto({ scope: 'pedidos.ler marketing.resumo.enviar' }), LIAME, CLIENT, [VOLTA]);
      expect(pedido).toMatchObject({ necessarias: ['pedidos.ler'], opcionais: ['marketing.resumo.enviar'] });
      for (const [chave, app] of Object.entries(APLICATIVOS_DO_CLIQUE)) {
        if (chave === 'liame') continue;
        expect([chave, [...app.necessarias, ...app.opcionais].includes('marketing.resumo.enviar')]).toEqual([chave, false]);
      }
    });

    it('a tela nova: o grupo próprio "envia", opcional e desligado, com o texto aprovado, o motivo, o "sem ela" e o que vai', () => {
      const t = montarTela(comResumo({ lojas: [entrada().lojas[0]] }));
      expect(t.versao).toBe(3);
      // Fora das leituras: nem nas opcionais, nem nos dados dos clientes.
      expect(t.opcionais.map((p) => p.id)).toEqual(['custos.ler', 'cupons.criar']);
      expect(t.dadosDosClientes.map((p) => p.id)).toEqual(['clientes.telefone.ler']);
      expect(t.envia).toEqual([
        {
          id: 'marketing.resumo.enviar',
          rotulo: 'Resumo do marketing para o Mister',
          frase:
            'Mandar ao Regem o resumo do marketing: os números do plano de conteúdo, das postagens e das campanhas, as sugestões e os avisos. Sem dado de cliente.',
          motivo: 'Para o Mister responder como vai o marketing e avisar o que pede atenção, sem você abrir o Liame.',
          naFrase: 'mandar o resumo do marketing',
          opcional: true,
          dadoPessoal: false,
          semEla: 'Desligado: o Mister não fala do marketing. O resto funciona.',
          disponivel: true,
          trava: null,
          grava: 'O Liame só guarda este resumo para o Mister ler; não muda nada da loja.',
          oQueVai: {
            vai: expect.stringMatching(/^o plano e o que saiu; .* os avisos \(conta desconectada, post que falhou, aprovação vencendo\)\.$/),
            nuncaVai: 'nome ou telefone de cliente, texto de comentário ou de Direct, senha ou chave de acesso.',
          },
          // Na ligação NOVA ela é opcional e DESLIGADA, com a chave: o botão "Autorizar" não a liga (D-PC-40).
          noBotao: false,
        },
      ]);
      expect(textoGuardado(t, { lojas: ['loja-centro'], ligadas: [], confirmouOutraEmpresa: false }).envia[0].ligada).toBe(false);
      expect(t.abertura).toBe(
        'O Liame mede quais anúncios viraram pedido no caixa. Ele só lê o que estiver listado aqui; não muda pedido, preço nem cardápio. ' +
          'Agora ele também pode mandar ao Regem o resumo do marketing, para o Mister: você decide abaixo. ' +
          'Você veio de app.agencialiame.com e volta para lá ao terminar.',
      );
      // As leituras seguem sem a frase de gravação.
      expect(t.necessarias.every((p) => p.grava === null)).toBe(true);
    });

    it('o "pede mais" na loja já ligada: só o resumo em "O que muda", com a frase da gravação e o botão "Liberar o resumo"', () => {
      const t = montarTela(
        comResumo({
          lojas: [{ id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: new Date('2026-09-30T15:00:00Z'), jaLiberado: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler', 'custos.ler', 'cupons.criar', 'clientes.telefone.ler'] }],
        }),
      );
      expect(t.modo).toBe('mais');
      expect(t.titulo).toBe('O Liame pede mais uma permissão');
      expect(t.abertura).toBe(
        'O Liame já lê a Brasa Centro desde 30/09/2026 e agora pede também para mandar ao Regem o resumo do marketing, para o Mister. Se você disser não, ele continua com o que já tinha.',
      );
      // P49 (D-PC-40): ela vem sozinha em "O que muda", SEM chave, e o "Liberar o resumo" a libera.
      expect(t.novas.map((p) => [p.id, p.opcional, p.noBotao, p.grava])).toEqual([
        ['marketing.resumo.enviar', true, true, 'O Liame só guarda este resumo para o Mister ler; não muda nada da loja.'],
      ]);
      expect(t.envia).toEqual([]);
      expect(t.botoes).toEqual({ autorizar: 'Liberar o resumo', cancelar: 'Agora não' });
      // A prova: ligada pelo clique no botão, mesmo sem a chave (a página não manda nada para ela).
      expect(textoGuardado(t, { lojas: ['loja-centro'], ligadas: [], confirmouOutraEmpresa: false }).novas.map((p) => [p.id, p.ligada])).toEqual([
        ['marketing.resumo.enviar', true],
      ]);
    });

    it('o "pede mais" com outra opcional junto: só o resumo vem pelo botão que o nomeia; a outra segue com a chave, desligada (#943)', () => {
      const t = montarTela(
        comResumo({
          lojas: [{ id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: new Date('2026-09-30T15:00:00Z'), jaLiberado: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler', 'cupons.criar', 'clientes.telefone.ler'] }],
        }),
      );
      expect(t.modo).toBe('mais');
      expect(t.novas.map((p) => [p.id, p.opcional, p.noBotao])).toEqual([
        ['custos.ler', true, false],
        ['marketing.resumo.enviar', true, true],
      ]);
      expect(t.botoes.autorizar).toBe('Liberar o resumo');
      const g = textoGuardado(t, { lojas: ['loja-centro'], ligadas: [], confirmouOutraEmpresa: false });
      expect(g.novas.map((p) => [p.id, p.ligada])).toEqual([['custos.ler', false], ['marketing.resumo.enviar', true]]);
      expect(textoGuardado(t, { lojas: ['loja-centro'], ligadas: ['custos.ler'], confirmouOutraEmpresa: false }).novas.map((p) => p.ligada)).toEqual([true, true]);
    });

    it('o "pede mais" sem o resumo não muda: a opcional nova segue com a chave e o botão de sempre', () => {
      const t = montarTela(
        entrada({
          lojas: [{ id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: new Date('2026-09-30T15:00:00Z'), jaLiberado: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler', 'custos.ler'] }],
          pedido: { ...entrada().pedido, opcionais: ['custos.ler', 'clientes.telefone.ler'] },
        }),
      );
      expect(t.novas.map((p) => [p.id, p.noBotao])).toEqual([['clientes.telefone.ler', false]]);
      expect(t.botoes.autorizar).toBe('Liberar o telefone');
      expect(textoGuardado(t, { lojas: ['loja-centro'], ligadas: [], confirmouOutraEmpresa: false }).novas[0].ligada).toBe(false);
    });

    it('a prova guarda o grupo "envia" com a decisão (ligada ou não)', () => {
      const t = montarTela(comResumo());
      expect(textoGuardado(t, { lojas: ['loja-centro'], ligadas: [], confirmouOutraEmpresa: false }).envia.map((p) => [p.id, p.ligada])).toEqual([
        ['marketing.resumo.enviar', false],
      ]);
      expect(textoGuardado(t, { lojas: ['loja-centro'], ligadas: ['marketing.resumo.enviar'], confirmouOutraEmpresa: false }).envia[0].ligada).toBe(true);
    });
  });

  // P55 (D-PC-97 a D-PC-102, mig 602): os pedidos de plano pelo Mister — no mesmo grupo e no mesmo fluxo do resumo.
  describe('os pedidos de plano pelo Mister (P55)', () => {
    const comPlano = (mudar: Partial<EntradaDaTela> = {}) =>
      entrada({
        pedido: { ...entrada().pedido, opcionais: ['custos.ler', 'cupons.criar', 'clientes.telefone.ler', 'marketing.resumo.enviar', 'marketing.plano.atender'] },
        ...mudar,
      });
    const LIGADA = { id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: new Date('2026-09-30T15:00:00Z') } as const;

    it('o Liame pode pedir pelo clique; opcional; nenhum outro aplicativo a pede', () => {
      expect(LIAME.opcionais).toContain('marketing.plano.atender');
      expect(LIAME.necessarias).not.toContain('marketing.plano.atender');
      const pedido = conferirPedido(pedidoCerto({ scope: 'pedidos.ler marketing.plano.atender' }), LIAME, CLIENT, [VOLTA]);
      expect(pedido).toMatchObject({ necessarias: ['pedidos.ler'], opcionais: ['marketing.plano.atender'] });
      for (const [chave, app] of Object.entries(APLICATIVOS_DO_CLIQUE)) {
        if (chave === 'liame') continue;
        expect([chave, [...app.necessarias, ...app.opcionais].includes('marketing.plano.atender')]).toEqual([chave, false]);
      }
    });

    it('a tela nova: no grupo "envia", depois do resumo, desligada, com o texto do protótipo; a abertura anuncia as duas', () => {
      const t = montarTela(comPlano({ lojas: [entrada().lojas[0]] }));
      expect(t.opcionais.map((p) => p.id)).toEqual(['custos.ler', 'cupons.criar']);
      expect(t.envia.map((p) => p.id)).toEqual(['marketing.resumo.enviar', 'marketing.plano.atender']);
      expect(t.envia[1]).toMatchObject({
        rotulo: 'Buscar os pedidos de plano que você faz ao Mister',
        frase: 'O Liame lê o período, os formatos e o nome de quem pediu, e diz ao Mister se deu certo. Não lê a sua conversa.',
        opcional: true,
        dadoPessoal: false,
        grava: 'Só um presidente pede, pelo Mister. O plano novo espera a sua aprovação no Liame, como sempre.',
        semEla: 'Desligado: o próximo plano se pede no Liame. O resto funciona.',
        noBotao: false,
      });
      expect(t.abertura).toContain(
        'Agora ele também pode mandar ao Regem o resumo do marketing, para o Mister e buscar os pedidos de plano que você faz ao Mister: você decide abaixo.',
      );
      // Nasce desligada: o "Autorizar" sem a chave não a liga.
      const g = textoGuardado(t, { lojas: ['loja-centro'], ligadas: ['marketing.resumo.enviar'], confirmouOutraEmpresa: false });
      expect(g.envia.map((p) => [p.id, p.ligada])).toEqual([['marketing.resumo.enviar', true], ['marketing.plano.atender', false]]);
    });

    it('o "pede mais" só dela: o botão que a nomeia ("Liberar os pedidos de plano") a libera, sem chave', () => {
      const t = montarTela(
        comPlano({
          lojas: [{ ...LIGADA, jaLiberado: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler', 'custos.ler', 'cupons.criar', 'clientes.telefone.ler', 'marketing.resumo.enviar'] }],
        }),
      );
      expect(t.modo).toBe('mais');
      expect(t.abertura).toBe(
        'O Liame já lê a Brasa Centro desde 30/09/2026 e agora pede também para buscar os pedidos de plano que você faz ao Mister. Se você disser não, ele continua com o que já tinha.',
      );
      expect(t.novas.map((p) => [p.id, p.opcional, p.noBotao])).toEqual([['marketing.plano.atender', true, true]]);
      expect(t.botoes).toEqual({ autorizar: 'Liberar os pedidos de plano', cancelar: 'Agora não' });
      expect(textoGuardado(t, { lojas: ['loja-centro'], ligadas: [], confirmouOutraEmpresa: false }).novas.map((p) => [p.id, p.ligada])).toEqual([
        ['marketing.plano.atender', true],
      ]);
    });

    it('o "pede mais" com o resumo junto: o botão nomeia as duas, e as duas saem ligadas pelo clique', () => {
      const t = montarTela(
        comPlano({ lojas: [{ ...LIGADA, jaLiberado: ['pedidos.ler', 'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler', 'custos.ler', 'cupons.criar', 'clientes.telefone.ler'] }] }),
      );
      expect(t.titulo).toBe('O Liame pede mais 2 permissões');
      expect(t.botoes.autorizar).toBe('Liberar o resumo e os pedidos de plano');
      expect(textoGuardado(t, { lojas: ['loja-centro'], ligadas: [], confirmouOutraEmpresa: false }).novas.map((p) => [p.id, p.ligada])).toEqual([
        ['marketing.resumo.enviar', true],
        ['marketing.plano.atender', true],
      ]);
    });
  });
});

// O ORZUNI (F6 do hub, 13/11/2026): o segundo aplicativo da DMS no clique. Ele lê o cardápio, não as vendas, e só tem o
// clique (sem a página de 01/10): os endereços de volta saem da ficha dele.
describe('autorização por clique — o Orzuni', () => {
  const ORZUNI = APLICATIVOS_DO_CLIQUE.orzuni;
  const VOLTA_ORZUNI = 'https://app.orzuni.com/importar/volta';
  const pedido = (mudar: Record<string, unknown> = {}) => ({
    response_type: 'code',
    redirect_uri: VOLTA_ORZUNI,
    scope: 'catalogo.ifood.ler catalogo.ler',
    state: 'estado-do-orzuni-1234567890',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    conta_nome: 'Lanchonete da Olga',
    conta_email: 'olga@orzuni.exemplo',
    ...mudar,
  });

  it('a ficha: só as duas leituras do cardápio, nenhuma opcional, nenhum dado pessoal nem financeiro; cada leitura com o motivo e a frase', () => {
    expect(ORZUNI.necessarias).toEqual(['catalogo.ler', 'catalogo.ifood.ler']);
    expect([ORZUNI.opcionais, ORZUNI.dadoPessoal, ORZUNI.financeiras]).toEqual([[], [], []]);
    for (const id of ORZUNI.necessarias) {
      expect(ORZUNI.motivos[id]).toMatch(/^Para /);
      expect(PERMISSAO_NA_TELA[id]?.frase.length).toBeGreaterThan(20);
    }
    // A frase do catálogo é a MESMA que o parceiro lê (aprovada em 10/10/2026): um texto só para a mesma permissão.
    expect(PERMISSAO_NA_TELA['catalogo.ler']).toEqual(FRASES_DO_PARCEIRO['catalogo.ler']);
  });

  it('o pedido: aceita as duas leituras, na ordem do catálogo, sem CNPJ; recusa vendas, cliente, custo e fichas', () => {
    const ok = conferirPedido(pedido(), ORZUNI, 'app-orzuni', [VOLTA_ORZUNI]);
    expect(ok).toMatchObject({ necessarias: ['catalogo.ler', 'catalogo.ifood.ler'], opcionais: [], contaQuePede: { nome: 'Lanchonete da Olga', cnpj: null } });
    for (const fora of ['pedidos.ler', 'clientes.telefone.ler', 'custos.ler', 'fichas.ler']) {
      expect(conferirPedido(pedido({ scope: `catalogo.ler ${fora}` }), ORZUNI, 'app-orzuni', [VOLTA_ORZUNI])).toEqual({
        erro: `A permissão "${fora}" não pode ser pedida por este aplicativo na autorização por clique.`,
      });
    }
  });

  it('os endereços de volta: o padrão da ficha; a variável troca a lista inteira; endereço sem https fica de fora; sem ficha, nenhum', () => {
    expect(voltasDoClique(ORZUNI.voltas, {})).toEqual([VOLTA_ORZUNI]);
    const env = { INTEGRACAO_ORZUNI_REDIRECT_URIS: ' https://orzuni.teste/volta , http://localhost:3999/importar/volta, http://ataque.exemplo/volta ' };
    expect(voltasDoClique(ORZUNI.voltas, env)).toEqual(['https://orzuni.teste/volta', 'http://localhost:3999/importar/volta']);
    expect(voltasDoClique(undefined, env)).toEqual([]);
    expect(voltasDoClique(APLICATIVOS_DO_CLIQUE.liame.voltas, env)).toEqual([]); // o Liame usa os da página de 01/10
  });

  it('a tela: o título e a abertura falam do cardápio; a conta sem CNPJ pede a confirmação de outra empresa', () => {
    const t = montarTela({
      cliente: 'orzuni',
      app: ORZUNI,
      dms: { empresa: 'DMS Exemplo Ltda', cnpj: '33444555000100' },
      pedido: {
        redirectUri: VOLTA_ORZUNI,
        necessarias: ['catalogo.ler', 'catalogo.ifood.ler'],
        opcionais: [],
        contaQuePede: { nome: 'Lanchonete da Olga', cnpj: null, email: 'olga@orzuni.exemplo', marca: null },
      },
      empresa: { nome: 'Brasa Burger', cnpj: '11222333000100' },
      lojas: [
        { id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] },
        { id: 'loja-praia', nome: 'Brasa Praia', tipo: 'filial', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] },
      ],
      verFinanceiro: false,
    });
    expect(t.modo).toBe('nova');
    expect(t.titulo).toBe('O Orzuni quer ler o cardápio das suas lojas');
    expect(t.abertura).toBe(
      'O Orzuni monta no iFood os produtos que estão no Regem e ainda faltam lá. Ele só lê o que estiver listado aqui; não muda pedido, ' +
        'preço nem cardápio no Regem. Você veio de app.orzuni.com e volta para lá ao terminar.',
    );
    expect(t.necessarias.map((p) => p.rotulo)).toEqual(['Produtos e adicionais', 'Preço do iFood']);
    expect([t.opcionais, t.dadosDosClientes]).toEqual([[], []]);
    expect(t.confirmacao?.titulo).toBe('A conta que pede é de outra empresa');
    expect(t.aplicativo.selo).toBe('Produto da DMS');
    // O título do Liame não mudou: ele segue sem o campo.
    expect(APLICATIVOS_DO_CLIQUE.liame.oQueLe).toBeUndefined();
  });
});

// O FAROL (F6 do hub, 15/11/2026): o terceiro aplicativo da DMS no clique. Ele lê o cardápio, as fichas e a fila da
// cozinha, as mesmas três da página de 01/10, que segue valendo: os endereços de volta são os dela (o console dele).
describe('autorização por clique — o Farol', () => {
  const FAROL = APLICATIVOS_DO_CLIQUE.farol;
  const VOLTA_FAROL = 'https://app.monitorfarol.com.br/api/regem/retorno';
  const pedido = (mudar: Record<string, unknown> = {}) => ({
    response_type: 'code',
    redirect_uri: VOLTA_FAROL,
    scope: 'producao.ler fichas.ler catalogo.ler',
    state: 'estado-do-farol-1234567890',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    conta_nome: 'Hamburgueria do Teste',
    conta_email: 'diretoria@farol.exemplo',
    ...mudar,
  });

  it('a ficha: as três leituras da página de 01/10, todas necessárias, nenhuma opcional, nenhum dado pessoal nem financeiro', () => {
    expect(FAROL.necessarias).toEqual(['catalogo.ler', 'fichas.ler', 'producao.ler']);
    expect([FAROL.opcionais, FAROL.dadoPessoal, FAROL.financeiras]).toEqual([[], [], []]);
    for (const id of FAROL.necessarias) {
      expect(FAROL.motivos[id]).toMatch(/^Para /);
      // Um texto só para a mesma permissão: a frase do clique é a que o parceiro já lê (aprovadas em 10/10/2026).
      expect(PERMISSAO_NA_TELA[id]).toEqual(FRASES_DO_PARCEIRO[id]);
    }
    // Sem `voltas`: a volta é a da página de 01/10 (o console do Farol).
    expect(FAROL.voltas).toBeUndefined();
    expect(clienteAutorizacao('farol', {})?.redirectUris).toEqual([VOLTA_FAROL]);
  });

  it('o pedido: aceita as três leituras, na ordem do catálogo, sem CNPJ; recusa vendas, cliente, custo e o preço do iFood', () => {
    const ok = conferirPedido(pedido(), FAROL, 'app-farol', [VOLTA_FAROL]);
    expect(ok).toMatchObject({ necessarias: ['catalogo.ler', 'fichas.ler', 'producao.ler'], opcionais: [], contaQuePede: { nome: 'Hamburgueria do Teste', cnpj: null } });
    for (const fora of ['pedidos.ler', 'clientes.telefone.ler', 'custos.ler', 'catalogo.ifood.ler', 'cupons.criar']) {
      expect(conferirPedido(pedido({ scope: `catalogo.ler ${fora}` }), FAROL, 'app-farol', [VOLTA_FAROL])).toEqual({
        erro: `A permissão "${fora}" não pode ser pedida por este aplicativo na autorização por clique.`,
      });
    }
  });

  it('a tela: o título fala do cardápio, das fichas e da fila; a abertura diz que ele não muda nada; sem CNPJ, a confirmação de outra empresa', () => {
    const t = montarTela({
      cliente: 'farol',
      app: FAROL,
      dms: { empresa: 'DMS Exemplo Ltda', cnpj: '33444555000100' },
      pedido: {
        redirectUri: VOLTA_FAROL,
        necessarias: ['catalogo.ler', 'fichas.ler', 'producao.ler'],
        opcionais: [],
        contaQuePede: { nome: 'Hamburgueria do Teste', cnpj: null, email: 'diretoria@farol.exemplo', marca: null },
      },
      empresa: { nome: 'Brasa Burger', cnpj: '11222333000100' },
      lojas: [{ id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] }],
      verFinanceiro: false,
    });
    expect(t.modo).toBe('nova');
    expect(t.titulo).toBe('O Farol quer ler o cardápio, as fichas técnicas e a fila da cozinha da sua loja');
    expect(t.abertura).toBe(
      'O Farol audita a operação da cozinha pela câmera e confere cada montagem com a ficha técnica. Ele só lê o que estiver listado ' +
        'aqui; não muda pedido, preço, cardápio nem ficha no Regem. Você veio de app.monitorfarol.com.br e volta para lá ao terminar.',
    );
    expect(t.necessarias.map((p) => p.rotulo)).toEqual(['Produtos e adicionais', 'Fichas técnicas', 'Pedidos em produção']);
    expect([t.opcionais, t.dadosDosClientes]).toEqual([[], []]);
    expect(t.confirmacao?.titulo).toBe('A conta que pede é de outra empresa');
    expect(t.aplicativo.selo).toBe('Produto da DMS');
  });
});

// O REGEMCAST (F6 do hub, 15/11/2026): o primeiro aplicativo que lê a EMPRESA INTEIRA, com dado de cliente (protótipo
// `clique-empresa-inteira.html` do hub). As mesmas leituras da chave `rgm_it_` de empresa dele (mig 302).
describe('autorização por clique — o RegemCast, a empresa inteira', () => {
  const CAST = APLICATIVOS_DO_CLIQUE.regemcast;
  const VOLTA_CAST = 'https://cast.dmsregem.com/integracoes/regem/volta';
  const pedido = (mudar: Record<string, unknown> = {}) => ({
    response_type: 'code',
    redirect_uri: VOLTA_CAST,
    scope: 'vendas.99food.ler clientes.ler pedidos.ler clientes.telefone.ler',
    state: 'estado-do-regemcast-123456',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    conta_nome: 'Brasa no RegemCast',
    conta_cnpj: '11.222.333/0002-00',
    conta_email: 'dono@cast.exemplo',
    ...mudar,
  });
  const entrada = (mudar: Partial<EntradaDaTela> = {}): EntradaDaTela => ({
    cliente: 'regemcast',
    app: CAST,
    dms: { empresa: 'DMS Exemplo Ltda', cnpj: '33444555000100' },
    pedido: {
      redirectUri: VOLTA_CAST,
      necessarias: ['pedidos.ler', 'clientes.telefone.ler', 'clientes.ler'],
      opcionais: ['vendas.99food.ler'],
      contaQuePede: { nome: 'Brasa no RegemCast', cnpj: '11222333000200', email: 'dono@cast.exemplo', marca: null },
    },
    empresa: { nome: 'Brasa Burger', cnpj: '11222333000100' },
    lojas: [
      { id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] },
      { id: 'loja-praia', nome: 'Brasa Praia', tipo: 'filial', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] },
      { id: 'loja-shop', nome: 'Brasa Shopping', tipo: 'filial', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] },
    ],
    verFinanceiro: false,
    ...mudar,
  });

  it('a ficha: a empresa inteira, os dados de cliente necessários e com o motivo, a 99 opcional; a volta é a da ficha', () => {
    expect(CAST.empresaInteira).toBe(true);
    expect(CAST.necessarias).toEqual(['pedidos.ler', 'clientes.ler', 'clientes.telefone.ler']);
    expect(CAST.opcionais).toEqual(['vendas.99food.ler']);
    expect(CAST.dadoPessoal).toEqual(['clientes.ler', 'clientes.telefone.ler', 'vendas.99food.ler']);
    expect(CAST.financeiras).toEqual([]);
    for (const id of [...CAST.necessarias, ...CAST.opcionais]) {
      expect(CAST.motivos[id]).toBeTruthy();
      expect(PERMISSAO_NA_TELA[id]?.frase).toBeTruthy();
    }
    expect(CAST.semElas['vendas.99food.ler']).toBe('Desligado: as campanhas não contam os pedidos da 99. O resto funciona.');
    // Nenhum outro aplicativo do clique lê a empresa inteira.
    expect(Object.entries(APLICATIVOS_DO_CLIQUE).filter(([, a]) => a.empresaInteira).map(([k]) => k)).toEqual(['regemcast']);
    expect(clienteAutorizacao('regemcast', {})).toBeNull(); // não tem a página de 01/10
    expect(voltasDoClique(CAST.voltas, {})).toEqual([VOLTA_CAST]);
    expect(voltasDoClique(CAST.voltas, { INTEGRACAO_REGEMCAST_REDIRECT_URIS: 'https://cast.teste/integracoes/regem/volta' })).toEqual([
      'https://cast.teste/integracoes/regem/volta',
    ]);
  });

  it('o pedido: aceita as quatro na ordem do catálogo (a 99 como opcional) e o pedido sem a 99; recusa o que o Liame lê', () => {
    expect(conferirPedido(pedido(), CAST, 'app-cast', [VOLTA_CAST])).toMatchObject({
      necessarias: ['pedidos.ler', 'clientes.telefone.ler', 'clientes.ler'],
      opcionais: ['vendas.99food.ler'],
      contaQuePede: { cnpj: '11222333000200' },
    });
    expect(conferirPedido(pedido({ scope: 'pedidos.ler clientes.ler clientes.telefone.ler' }), CAST, 'app-cast', [VOLTA_CAST])).toMatchObject({ opcionais: [] });
    for (const fora of ['cupons.ler', 'custos.ler', 'cupons.criar', 'catalogo.ler', 'clientes.anonimizacao.ler']) {
      expect(conferirPedido(pedido({ scope: `pedidos.ler ${fora}` }), CAST, 'app-cast', [VOLTA_CAST])).toEqual({
        erro: `A permissão "${fora}" não pode ser pedida por este aplicativo na autorização por clique.`,
      });
    }
  });

  it('a tela: o bloco da empresa no lugar das caixas, todas as lojas marcadas, sem o modo "mais"; a mesma raiz de CNPJ não pede confirmação', () => {
    const t = montarTela(entrada());
    expect(t.modo).toBe('nova');
    expect(t.titulo).toBe('O RegemCast quer ler os clientes e as compras da sua empresa');
    expect(t.abertura).toBe(
      'O RegemCast monta as campanhas de WhatsApp com quem já comprou de você. Ele só lê o que estiver listado aqui; não muda ' +
        'pedido, preço nem cadastro no Regem. Você veio de cast.dmsregem.com e volta para lá ao terminar.',
    );
    expect(t.ajudaLojas).toBeNull();
    expect(t.lojas.map((l) => [l.marcada, l.nota])).toEqual([[true, null], [true, null], [true, null]]);
    expect(t.empresaInteira).toEqual({
      titulo: 'A empresa inteira',
      ajuda: 'O RegemCast lê a empresa toda, como as campanhas: uma ligação só, para todas as lojas.',
      nome: 'Brasa Burger',
      resumo: '3 lojas hoje',
      lojas: 'Brasa Centro (matriz), Brasa Praia e Brasa Shopping. As lojas que abrirem depois entram sozinhas.',
      aviso: 'A ligação é da empresa: não dá para deixar uma loja de fora. Para parar, revogue a ligação.',
      ja: null,
    });
    expect(t.necessarias.map((p) => [p.rotulo, p.dadoPessoal])).toEqual([
      ['Pedidos', false],
      ['Telefone do cliente no pedido', true],
      ['Clientes', true],
    ]);
    expect(t.dadosDosClientes.map((p) => [p.id, p.opcional, p.dadoPessoal])).toEqual([['vendas.99food.ler', true, true]]);
    expect(t.confirmacao).toBeNull();
    expect(t.botoes).toEqual({ autorizar: 'Autorizar a empresa', cancelar: 'Cancelar' });
    expect(t.nota).toBe(
      'A empresa ganha uma ligação só, que vai direto do Regem para o RegemCast: ninguém vê nem copia código ou senha. Vale até ' +
        'você revogar, em Configurações › Aplicativos conectados, ou no próprio RegemCast.',
    );
    expect(t.rodape).toBe(
      'Fica registrado: quem autorizou, quando, este texto (versão 3), a empresa e o que foi liberado. Os presidentes da empresa recebem um e-mail.',
    );
    // Mesmo com todas as lojas "conectadas" (o que nunca acontece: o acesso dele é sem loja), não vira "pede mais".
    const conectadas = entrada({ lojas: entrada().lojas.map((l) => ({ ...l, conectadaDesde: new Date('2026-10-01T12:00:00Z'), jaLiberado: ['pedidos.ler'] })) });
    expect(montarTela(conectadas).modo).toBe('nova');
  });

  it('a tela: a empresa que já tem acesso diz desde quando e o que ele libera; a conta de outra raiz pede a confirmação da empresa', () => {
    const t = montarTela(
      entrada({ daEmpresa: { desde: new Date('2026-10-01T15:00:00Z'), jaLiberado: ['vendas.99food.ler', 'pedidos.ler'] } }),
    );
    expect(t.empresaInteira?.ja).toEqual({
      desde: '2026-10-01T15:00:00.000Z',
      frase: 'O RegemCast já lê a empresa desde 01/10/2026. O que já foi liberado continua valendo; autorizar soma o que estiver ligado aqui.',
      permissoes: [
        { id: 'pedidos.ler', rotulo: 'Pedidos' },
        { id: 'vendas.99food.ler', rotulo: 'Vendas da 99Food' },
      ],
    });
    const outra = montarTela(
      entrada({ pedido: { ...entrada().pedido, contaQuePede: { nome: 'Agência X', cnpj: '44555666000100', email: 'x@agencia.exemplo', marca: null } } }),
    );
    expect(outra.confirmacao).toEqual({
      titulo: 'A conta que pede é de outra empresa',
      texto: 'A Agência X (CNPJ 44.555.666/0001-00) vai ver, pelo RegemCast, os dados da sua empresa listados aqui. Continue só se você contratou essa empresa.',
      rotulo: 'Contratei a Agência X e quero ligar a conta dela à minha empresa',
    });
    // A prova: todas as lojas marcadas e o bloco da empresa com o que ele leu.
    const prova = textoGuardado(t, { lojas: ['loja-centro', 'loja-praia', 'loja-shop'], ligadas: [], confirmouOutraEmpresa: false });
    expect(prova.lojas.every((l) => l.marcada)).toBe(true);
    expect(prova.empresaInteira?.resumo).toBe('3 lojas hoje');
    expect(prova.confirmouOutraEmpresa).toBeNull();
  });
});

// O GOGEM (F6 do hub, 15/11/2026; protótipo `clique-gogem.html` do hub): o totem, loja por loja, e a PRIMEIRA escrita de
// venda pelo clique. As mesmas três permissões do token `rgm_it_` dele (mig 323), todas necessárias.
describe('autorização por clique — o GoGeM, o totem que lança venda', () => {
  const GOGEM = APLICATIVOS_DO_CLIQUE.gogem;
  const VOLTA_GOGEM = 'https://app.gogem.com.br/integracoes/regem/volta';
  const TOTEM = ['totem.catalogo.ler', 'totem.produtos.pausar', 'totem.vendas.lancar'];
  const pedido = (mudar: Record<string, unknown> = {}) => ({
    response_type: 'code',
    redirect_uri: VOLTA_GOGEM,
    scope: 'totem.vendas.lancar totem.catalogo.ler totem.produtos.pausar',
    state: 'estado-do-gogem-1234567890',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    conta_nome: 'Brasa no GoGeM',
    conta_cnpj: '11.222.333/0001-00',
    conta_email: 'dono@gogem.exemplo',
    ...mudar,
  });

  it('a ficha: por loja, as três do totem necessárias, nenhuma opcional, a volta do painel do GoGeM', () => {
    expect(GOGEM.empresaInteira).toBeUndefined();
    expect(GOGEM.necessarias).toEqual(TOTEM);
    expect([GOGEM.opcionais, GOGEM.dadoPessoal, GOGEM.financeiras]).toEqual([[], [], []]);
    for (const id of GOGEM.necessarias) {
      expect(GOGEM.motivos[id]).toMatch(/^Para /);
      expect(PERMISSAO_NA_TELA[id]?.frase).toBeTruthy();
    }
    expect(clienteAutorizacao('gogem', {})).toBeNull(); // só o clique, sem a página de 01/10
    expect(voltasDoClique(GOGEM.voltas, {})).toEqual([VOLTA_GOGEM]);
    expect(GOGEM.naoPode.map((n) => n.rotulo)).toEqual([
      'Mudar preço ou cardápio no Regem',
      'Cancelar ou mudar uma venda',
      'Ver clientes e as outras vendas',
      'Entrar no seu Regem',
    ]);
  });

  it('o pedido: aceita as três na ordem do catálogo; recusa leitura de vendas, clientes, cardápio da porta e escrita de cupom', () => {
    expect(conferirPedido(pedido(), GOGEM, 'app-gogem', [VOLTA_GOGEM])).toMatchObject({ necessarias: TOTEM, opcionais: [] });
    for (const fora of ['pedidos.ler', 'clientes.ler', 'catalogo.ler', 'cupons.criar', 'custos.ler']) {
      expect(conferirPedido(pedido({ scope: `totem.catalogo.ler ${fora}` }), GOGEM, 'app-gogem', [VOLTA_GOGEM])).toEqual({
        erro: `A permissão "${fora}" não pode ser pedida por este aplicativo na autorização por clique.`,
      });
    }
  });

  it('a página: o título diz que lança venda, a abertura diz o que ele não muda, as lojas para marcar e o "não pode"', () => {
    const t = montarTela({
      cliente: 'gogem',
      app: GOGEM,
      dms: { empresa: 'DMS Exemplo Ltda', cnpj: '33444555000100' },
      pedido: {
        redirectUri: VOLTA_GOGEM,
        necessarias: TOTEM as any,
        opcionais: [],
        contaQuePede: { nome: 'Brasa no GoGeM', cnpj: '11222333000100', email: 'dono@gogem.exemplo', marca: null },
      },
      empresa: { nome: 'Brasa Burger', cnpj: '11222333000100' },
      lojas: [
        { id: 'loja-centro', nome: 'Brasa Centro', tipo: 'matriz', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] },
        { id: 'loja-praia', nome: 'Brasa Praia', tipo: 'filial', fuso: 'America/Sao_Paulo', conectadaDesde: null, jaLiberado: [] },
      ],
      verFinanceiro: false,
    });
    expect(t.titulo).toBe('O GoGeM quer ler o cardápio e lançar as vendas do totem das suas lojas');
    expect(t.abertura).toBe(
      'O GoGeM é o totem de autoatendimento: mostra o cardápio do Regem e lança no Regem a venda feita nele. Ele não muda ' +
        'preço nem venda já lançada no Regem; no cardápio, só pausa um produto no canal do totem. Você veio de app.gogem.com.br ' +
        'e volta para lá ao terminar.',
    );
    expect(t.empresaInteira).toBeUndefined();
    expect(t.lojas.map((l) => l.marcada)).toEqual([false, false]); // C-2: com mais de uma loja, nenhuma vem marcada
    expect(t.necessarias.map((p) => p.rotulo)).toEqual(['Cardápio do totem', 'Pausar produtos no totem', 'Lançar a venda do totem']);
    expect(t.necessarias[2].frase).toContain('Registrar no Regem a venda feita no totem');
    expect(t.confirmacao).toBeNull();
    expect(t.aplicativo.selo).toBe('Produto da DMS');
  });
});

// O REGEMBOARD (F6 do hub, 15/11/2026; protótipo `clique-regemboard.html`; mig 429): o menu nas TVs, loja por loja e SÓ
// leitura — o catálogo e o que está esgotado. A permissão nova (`catalogo.disponibilidade.ler`) é só de produto da DMS.
describe('autorização por clique — o RegeMBoard, o menu nas TVs', () => {
  const BOARD = APLICATIVOS_DO_CLIQUE.regemboard;
  const VOLTA_BOARD = 'https://app.regemboard.com/integracoes/regem/volta';
  const LEITURAS = ['catalogo.ler', 'catalogo.disponibilidade.ler'];
  const pedido = (mudar: Record<string, unknown> = {}) => ({
    response_type: 'code',
    redirect_uri: VOLTA_BOARD,
    scope: 'catalogo.disponibilidade.ler catalogo.ler',
    state: 'estado-do-board-1234567890',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    conta_nome: 'Brasa no RegeMBoard',
    conta_cnpj: '11.222.333/0001-00',
    conta_email: 'dono@board.exemplo',
    ...mudar,
  });

  it('a ficha: por loja, as duas leituras necessárias, nenhuma opcional, a volta do painel do RegeMBoard', () => {
    expect(BOARD.empresaInteira).toBeUndefined();
    expect(BOARD.necessarias).toEqual(LEITURAS);
    expect([BOARD.opcionais, BOARD.dadoPessoal, BOARD.financeiras]).toEqual([[], [], []]);
    for (const id of BOARD.necessarias) {
      expect(BOARD.motivos[id]).toMatch(/^Para /);
      expect(PERMISSAO_NA_TELA[id]?.frase).toBeTruthy();
    }
    expect(PERMISSAO_NA_TELA['catalogo.disponibilidade.ler']?.frase).toBe(
      'Se cada produto e cada adicional está à venda agora nesta loja: esgotado, pausado ou fora do cardápio. Sem preço.',
    );
    expect(clienteAutorizacao('regemboard', {})).toBeNull(); // só o clique, sem a página de 01/10
    expect(voltasDoClique(BOARD.voltas, {})).toEqual([VOLTA_BOARD]);
    expect(BOARD.naoPode.map((n) => n.rotulo)).toEqual(['Mudar qualquer coisa no Regem', 'Ver vendas, clientes ou valores', 'Entrar no seu Regem']);
  });

  it('o pedido: aceita as duas na ordem do catálogo; recusa vendas, clientes, custo, cupom e o totem', () => {
    expect(conferirPedido(pedido(), BOARD, 'app-board', [VOLTA_BOARD])).toMatchObject({ necessarias: LEITURAS, opcionais: [] });
    for (const fora of ['pedidos.ler', 'clientes.ler', 'custos.ler', 'cupons.criar', 'totem.vendas.lancar', 'catalogo.ifood.ler']) {
      expect(conferirPedido(pedido({ scope: `catalogo.ler ${fora}` }), BOARD, 'app-board', [VOLTA_BOARD])).toEqual({
        erro: `A permissão "${fora}" não pode ser pedida por este aplicativo na autorização por clique.`,
      });
    }
  });
});
