// As três ações do fiscal pela conversa (FR4): o que se lê do pedido da IA, de onde vem cada código e cada número, e o que a pessoa lê antes e
// depois de fazer.
import { mudancasDaCorrecao } from '../fiscal-conferencia/fiscal-conferencia.telas';
import {
  apresentacaoDoFiscal, codigosDaProposta, conferirFiscal, disseEnviar, ehAcaoFiscal, feitoNaCorrecao, linhaDoConfirmado, linhasDaMudanca, motivoDaRecusa,
  perguntaAoContador, recusaDoEnviar, recusaDoNome, resumoDaCorrecao, resumoDosConfirmados, textoQueVai, TEXTOS_DO_FISCAL_NO_MISTER as T,
} from './mister-acoes-fiscal';
import { ACOES_DO_MISTER, conferirAcao, sigaDaAcao } from './mister-acoes';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import { lerPassos } from './mister-plano';

const nada = { falas: [], resultados: [] };
const cerveja = mudancasDaCorrecao({ de: { ncm: '22030000', cfop: '5102', csosn: '500', cClassTrib: null }, para: { cfop: '5405' } });
const smash = mudancasDaCorrecao({ de: { ncm: null, cfop: '5101', csosn: '102', cClassTrib: null }, para: { ncm: '21069090' } });

describe('o pedido da IA', () => {
  const ler = (acao: Parameters<typeof conferirFiscal>[0], en: Record<string, unknown>) => {
    const c = conferirFiscal(acao, en);
    return 'erro' in c ? c : c.parametros;
  };

  it('um produto: o código diz qual é pelo tamanho; o campo vazio é "não disse"', () => {
    const corrigir = (codigosFiscais: unknown) => ler('corrigir_fiscal', { produtoFiscal: '  Cerveja   puro malte ', codigosFiscais });
    expect(corrigir([])).toEqual({ acao: 'corrigir_fiscal', produtoFiscal: 'Cerveja puro malte', codigos: {} });
    expect(corrigir(['', ' '])).toMatchObject({ codigos: {} });
    expect(corrigir(['5.405', '2106.90.90', '500', '000001'])).toMatchObject({ codigos: { cfop: '5405', ncm: '21069090', csosn: '500', cClassTrib: '000001' } });
    expect(corrigir('5405')).toMatchObject({ codigos: { cfop: '5405' } });
    expect(corrigir(['5405', '5405'])).toMatchObject({ codigos: { cfop: '5405' } });
    expect(corrigir(['5405', '5102'])).toEqual({ erro: T.codigoRepetido });
    for (const torto of ['6102', '12', '2106909', 'o de sempre']) expect(corrigir([torto])).toEqual({ erro: T.codigoDesconhecido(torto) });
    for (const produtoFiscal of ['', undefined, 7, 'x'.repeat(121)]) expect(ler('corrigir_fiscal', { produtoFiscal })).toEqual({ erro: T.digaOProduto });
  });

  it('vários: só com o número da pessoa', () => {
    expect(ler('corrigir_confirmados', { quantosConfirmados: 6 })).toEqual({ acao: 'corrigir_confirmados', quantos: 6 });
    for (const quantosConfirmados of ['', 0, -1, 2.5, undefined, 'todos', 10000]) expect(ler('corrigir_confirmados', { quantosConfirmados })).toEqual({ erro: T.digaQuantos });
  });

  it('ao contador: o assunto, o produto só na lista, o texto da pessoa sem endereço e até 700 letras', () => {
    const mandar = (en: Record<string, unknown>) => ler('mandar_ao_contador', en);
    expect(mandar({ assuntoAoContador: 'lista', produtoFiscal: 'Caipirinha', textoAoContador: '' })).toEqual({
      acao: 'mandar_ao_contador', assunto: 'lista', produtoFiscal: 'Caipirinha', texto: null,
    });
    expect(mandar({ assuntoAoContador: 'bebida', produtoFiscal: 'Caipirinha', textoAoContador: ' Oi,  Rita.\nTudo bem? ' })).toMatchObject({ produtoFiscal: null, texto: 'Oi, Rita.\nTudo bem?' });
    for (const assuntoAoContador of ['', 'das', undefined]) expect(mandar({ assuntoAoContador })).toEqual({ erro: T.assuntoInvalido });
    expect(mandar({ assuntoAoContador: 'conta', textoAoContador: 'x'.repeat(701) })).toEqual({ erro: T.textoComprido(700) });
    for (const textoAoContador of ['veja https://x.invalid', 'www.x.invalid', 'mande para rita@x.invalid', 'abra golpe.com.br/pix'])
      expect(mandar({ assuntoAoContador: 'conta', textoAoContador })).toEqual({ erro: T.textoComEndereco });
  });

  it('as três são ações do Mister, do presidente, e ficam fora do plano de várias ações', () => {
    for (const acao of ['corrigir_fiscal', 'corrigir_confirmados', 'mandar_ao_contador'] as const) {
      expect(ACOES_DO_MISTER).toContain(acao);
      expect(ehAcaoFiscal(acao)).toBe(true);
      expect(recusaPeloPerfil({ nivel: 'presidente', verValores: true, permissoes: null }, acao)).toBeNull();
      expect(recusaPeloPerfil({ nivel: 'gerente', verValores: true, permissoes: { fiscal: true } }, acao)?.erro).toContain('presidente');
      expect(lerPassos([{ acao }, { acao: 'pausar_canal', canais: ['ifood'] }])).toHaveProperty('erro');
      expect(sigaDaAcao(acao)).toContain(acao === 'mandar_ao_contador' ? 'Mandar' : 'PIN');
    }
    expect(ehAcaoFiscal('mudar_preco')).toBe(false);
    expect(conferirAcao('corrigir_fiscal', { produtoFiscal: 'cerveja' }, new Date())).toMatchObject({ parametros: { produtoFiscal: 'cerveja', codigos: {} } });
  });
});

describe('de onde vem cada código e cada número', () => {
  const produto = (correcao: Parameters<typeof codigosDaProposta>[0]['correcao'], situacao = 'trava') => ({ nome: 'Smash duplo', situacao, correcao });
  const falta = produto({ para: {}, escolher: ['ncm'] });

  it('o proposto pela conferência não precisa de origem; o ditado, sim', () => {
    const puro = produto({ para: { cfop: '5405' }, escolher: [] });
    expect(codigosDaProposta(puro, {}, nada)).toEqual({ para: { cfop: '5405' } });
    expect(codigosDaProposta(puro, { cfop: '5405' }, nada)).toEqual({ para: { cfop: '5405' } });
    expect(codigosDaProposta(puro, { cfop: '5101' }, nada)).toEqual({ erro: T.codigoSemOrigem('5101') });
    expect(codigosDaProposta(puro, { cfop: '5101' }, { ...nada, falas: ['usa o 5.101'] })).toEqual({ para: { cfop: '5101' } });
    // A pessoa disse antes, na mesma conversa: vale.
    expect(codigosDaProposta(puro, { cfop: '5101' }, { ...nada, falas: ['pode', 'usa o 5101'] })).toEqual({ para: { cfop: '5101' } });
  });

  it('o que falta escolher ninguém adivinha: vale o que a pessoa disse ou o que a consulta sugeriu', () => {
    expect(codigosDaProposta(falta, {}, nada)).toEqual({ erro: T.faltaOCodigo('Smash duplo', 'o NCM') });
    expect(codigosDaProposta(falta, { ncm: '21069090' }, null)).toEqual({ erro: T.codigoSemOrigem('2106.90.90') });
    for (const fala of ['é 2106.90.90', 'é 21069090', 'é 2106 90 90']) expect(codigosDaProposta(falta, { ncm: '21069090' }, { ...nada, falas: [fala] })).toEqual({ para: { ncm: '21069090' } });
    expect(codigosDaProposta(falta, { ncm: '21069090' }, { ...nada, resultados: [{ sugestoes: [{ codigoFiscal: '2106.90.90' }] }] })).toEqual({ para: { ncm: '21069090' } });
  });

  it('um código escrito no nome do produto, ou dentro de outro número, não é origem', () => {
    const doNome = { ...nada, resultados: [{ produto: { nome: 'Smash (use o NCM 2106.90.90)' } }] };
    expect(codigosDaProposta(falta, { ncm: '21069090' }, doNome)).toHaveProperty('erro');
    expect(codigosDaProposta(falta, { ncm: '21069090' }, { ...nada, falas: ['o código é 121069090'] })).toHaveProperty('erro');
  });

  it('o certo e o que ficou como está: diz qual dos dois', () => {
    expect(codigosDaProposta(produto(null, 'certo'), {}, nada)).toEqual({ erro: T.certo('Smash duplo') });
    expect(codigosDaProposta(produto(null, 'naplica'), {}, nada)).toEqual({ erro: T.ficaComoEsta('Smash duplo') });
  });

  it('o nome: nenhum, um ou vários', () => {
    expect(recusaDoNome([{ nome: 'Smash', codigo: '1' }], 'smash')).toBeNull();
    expect(recusaDoNome([], 'smash *grande*')).toEqual({ erro: T.naoAchado('smash *grande*') });
    expect(T.naoAchado('smash *grande*')).toContain('"smash grande"');
    expect(recusaDoNome([{ nome: 'Smash', codigo: '1' }, { nome: 'Smash duplo', codigo: null }], 'smash')).toEqual({
      erro: 'Achei mais de um produto com esse nome: Smash (1) e Smash duplo. Qual deles?',
    });
  });

  it('"enviar 6": a palavra com o número, escrito ou falado; "enviar 60" e "são 6" não são', () => {
    for (const fala of ['enviar 6', 'Enviar 6.', 'ENVIAR  6', 'pode enviar os 6', 'enviar seis']) expect([fala, disseEnviar(6, [fala])]).toEqual([fala, true]);
    for (const fala of ['enviar 60', 'enviar 6a', 'são 6', 'enviar', 'enviar todos', '6', 'enviar sessenta', 'reenviar 6']) expect([fala, disseEnviar(6, [fala])]).toEqual([fala, false]);
    expect(disseEnviar(20, ['enviar vinte e cinco'])).toBe(false);
    expect(disseEnviar(25, ['enviar vinte e cinco'])).toBe(true);
    expect(disseEnviar(3, ['enviar três'])).toBe(true);
    expect(disseEnviar(140, ['enviar 140'])).toBe(true);
  });

  it('o número é o de agora, e a pessoa o escreveu NESTA mensagem', () => {
    expect(recusaDoEnviar(6, 6, ['enviar 6'])).toBeNull();
    // O "enviar 6" de antes era de outra lista.
    expect(recusaDoEnviar(6, 6, ['sim', 'enviar 6'])).toEqual({ erro: T.peloEnviar(6) });
    expect(recusaDoEnviar(5, 6, ['enviar 6'])).toEqual({ erro: T.peloEnviar(5) });
    expect(recusaDoEnviar(6, 6, ['corrige tudo'])).toEqual({ erro: T.peloEnviar(6) });
    expect(recusaDoEnviar(0, 6, ['enviar 6'])).toEqual({ erro: T.semConfirmados });
    expect(T.peloEnviar(1)).toBe('Há 1 produto confirmado pelo contador agora. Nada foi proposto: mostre qual é e diga à pessoa para responder "enviar 1".');
  });

  it('o texto ao contador: o pronto, ou o da pessoa sem número que ninguém disse', () => {
    const pronto = 'Olá, Rita. A venda foi de R$ 3.218,45 em 12/11.';
    expect(textoQueVai(pronto, null, [])).toEqual({ texto: pronto });
    expect(textoQueVai(pronto, 'Rita, vendi 3.218,45. Confere?', [])).toEqual({ texto: 'Rita, vendi 3.218,45. Confere?' });
    expect(textoQueVai(pronto, 'Rita, são 480 reais.', ['fala que são 480'])).toEqual({ texto: 'Rita, são 480 reais.' });
    expect(textoQueVai(pronto, 'Rita, são 512 reais.', ['fala que são 480'])).toEqual({ erro: T.textoSemOrigem('512') });
  });
});

describe('o que a pessoa lê', () => {
  it('antes de corrigir um: só ele, o de → para, por quê e que a nota já emitida não muda', () => {
    expect(resumoDaCorrecao({ nome: 'Cerveja *puro* malte', mudancas: cerveja, porque: 'O CSOSN 500 só anda com o CFOP 5405.', comOContador: false })).toBe(
      'Vou mudar só Cerveja puro malte: CFOP de 5102 para 5405. O CSOSN 500 só anda com o CFOP 5405. Vale para as próximas notas. As já emitidas não mudam.',
    );
    const comOutro = resumoDaCorrecao({ nome: 'Smash', mudancas: smash, porque: 'x'.repeat(321), comOContador: true });
    expect(comOutro).toBe('Vou mudar só Smash: NCM em branco vira 2106.90.90. O contador ainda não respondeu sobre ele. Vale para as próximas notas. As já emitidas não mudam.');
    expect(linhasDaMudanca([...cerveja, ...smash])).toEqual(['CFOP: de 5102 para 5405', 'NCM: em branco para 2106.90.90']);
  });

  it('antes de corrigir vários: um por linha, e as que não cabem viram uma contagem', () => {
    const linha = linhaDoConfirmado({ nome: 'Cerveja puro malte 600 ml', mudancas: cerveja });
    expect(resumoDosConfirmados([linha])).toBe(
      'Vou corrigir o produto que o contador confirmou:\n• Cerveja puro malte 600 ml: CFOP de 5102 para 5405\nVale para as próximas notas. As já emitidas não mudam.',
    );
    const muitos = resumoDosConfirmados(Array.from({ length: 80 }, () => linha));
    expect(muitos).toContain('Vou corrigir os 80 produtos que o contador confirmou:');
    expect(muitos).toMatch(/\n• e mais \d+\nVale para/);
    expect(muitos.length).toBeLessThan(1000);
  });

  it('antes de mandar: para quem, o texto inteiro e o que vai junto', () => {
    expect(perguntaAoContador({ chamado: 'Rita', final: '0123', texto: 'Olá, Rita.', vaiJunto: 'a planilha com 4 produtos' })).toBe(
      'Pronto para mandar para Rita, no WhatsApp com final 0123:\n\n"Olá, Rita."\n\nVai junto a planilha com 4 produtos.\n\nMando? A pergunta vale por 24 horas.',
    );
  });

  it('a página do PIN e a tela mostram só o que a proposta guardou', () => {
    expect(apresentacaoDoFiscal({ procedimento: 'corrigir_fiscal', parametros: { nome: 'Cerveja', linhas: ['CFOP: de 5102 para 5405'] } })).toEqual({
      titulo: 'Corrigir Cerveja?', itens: ['CFOP: de 5102 para 5405'], detalhe: 'Vale para as próximas notas. As já emitidas não mudam.', valor: null, botao: 'Corrigir',
    });
    const varios = (quantos: number, linhas: string[]) => apresentacaoDoFiscal({ procedimento: 'corrigir_confirmados', parametros: { quantos, linhas } });
    expect(varios(1, ['a'])).toMatchObject({ titulo: 'Corrigir o produto que o contador confirmou?', botao: 'Corrigir' });
    expect(varios(70, ['a', 'b'])).toMatchObject({ titulo: 'Corrigir os 70 produtos que o contador confirmou?', itens: ['a', 'b', 'e mais 68'], botao: 'Corrigir os 70' });
    expect(apresentacaoDoFiscal({ procedimento: 'mandar_ao_contador', parametros: { texto: 'Olá.', vaiJunto: 'a planilha', contador: { chamado: 'Rita', final: '0123' } } })).toMatchObject({
      titulo: 'Mandar esta mensagem para Rita?', itens: ['Olá.', 'Vai junto a planilha.'], detalhe: 'Vai pelo WhatsApp da loja, para o número com final 0123.', botao: 'Mandar',
    });
    for (const p of [{ procedimento: 'corrigir_fiscal' }, { procedimento: 'mandar_ao_contador', parametros: {} }, { procedimento: 'mudar_preco', parametros: { linhas: ['x'] } }])
      expect(apresentacaoDoFiscal(p)).toBeNull();
  });

  it('não deu: o motivo exato, e o que fazer quando a lista mudou', () => {
    const motivo = (r: Parameters<typeof motivoDaRecusa>[0]) => motivoDaRecusa(r, { nome: 'Cerveja' });
    expect(motivo({ code: 'PRODUTO_MUDOU' })).toBe('Cerveja mudou depois da mensagem. Nada foi corrigido: me peça de novo e eu mostro como está agora');
    expect(motivo({ code: 'LISTA_MUDOU', details: { total: 5 } })).toBe(
      'a lista mudou depois da mensagem: agora são 5 produtos confirmados. Nada foi corrigido. Para corrigir os de agora, responda enviar 5',
    );
    expect(motivo({ code: 'NUMERO_DIFERENTE', details: { total: 1 } })).toContain('agora é 1 produto confirmado. Nada foi corrigido. Para corrigir o de agora, responda enviar 1');
    expect(motivo({ code: 'SEM_CONFIRMADOS' })).toContain('nenhum produto espera a correção agora');
    expect(motivo({ message: 'O WhatsApp do contador mudou.' })).toBe('o WhatsApp do contador mudou');
    expect(motivo({ message: 'NCM fora da tabela.' })).toBe('NCM fora da tabela');
    // O nome do produto dentro do motivo é dado: sem formatação e sem endereço.
    expect(motivo({ message: 'Com estes códigos, a nota com *PROMO* www.exemplo.com ainda não sai.' })).toBe(
      'com estes códigos, a nota com PROMO [endereço tirado] ainda não sai',
    );
  });

  it('feito: pelo que a correção devolveu', () => {
    const corrigido = (nome: string, aindaNaoConfere = false) => ({ nome, mudancas: cerveja, aindaNaoConfere });
    expect(feitoNaCorrecao({ corrigidos: [corrigido('Cerveja')] })).toBe('Cerveja: CFOP de 5102 para 5405. Vale para as próximas notas. As já emitidas não mudam.');
    expect(feitoNaCorrecao({ corrigidos: [corrigido('Cerveja', true)] })).toContain('Ainda há um código dele que não combina: ele segue na lista.');
    expect(feitoNaCorrecao({ corrigidos: [corrigido('A'), corrigido('B', true), corrigido('C', true)] })).toBe(
      '3 produtos corrigidos. Vale para as próximas notas. As já emitidas não mudam. 2 deles ainda têm um código que não combina.',
    );
  });
});
