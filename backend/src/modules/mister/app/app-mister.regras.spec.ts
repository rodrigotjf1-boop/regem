import { generateKeyPairSync, sign } from 'node:crypto';
import { appDoMisterLigado } from '../../../common/app-do-mister';
import { rotaDoAppDoMister } from '../../../auth/sessao-do-app-do-mister';
import { mensagemDoCodigoPeloModelo, MODELO_DO_CODIGO, pedidoDeAprovacao } from '../mister-modelos';
import {
  ajustesDe, aMesmaNoitePassada, assinaturaVale, chaveDoCelular, ehAFraseDaEntrada, FRASE_DA_ENTRADA, horaFalada, lerCelular, mesmoResumo, numeroDoCelular, oQueOCelularAssina,
  resumoDoCodigo, sugestoesDoInicio, TEXTOS_DO_APP, trechosAteAgora, turnoNaTela, vendasNaTela,
} from './app-mister.regras';

// As contas puras do aplicativo do Mister. Os números são inventados.

const par = (curva: string) => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: curva });
  return { privateKey, spki: (publicKey.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64') };
};

describe('o número e o código', () => {
  it('lê o celular de qualquer jeito que a pessoa escreva, e recusa o que não é celular', () => {
    for (const dito of ['(21) 95555-0101', '21955550101', '+55 21 95555-0101', '021955550101', '552155550101'.replace('5555', '8555')]) expect(numeroDoCelular(dito)).toMatch(/^219\d{8}$/);
    expect(numeroDoCelular('(21) 95555-0101')).toBe('21955550101');
    for (const dito of ['2133334444', '999', '', '00955550101', null, 5, 'x'.repeat(31)]) expect(numeroDoCelular(dito)).toBeNull();
  });

  it('a frase do link vale com outra caixa, acento e pontuação; uma pergunta com ela dentro, não', () => {
    for (const t of [FRASE_DA_ENTRADA, 'quero entrar no app do mister.', '  Quero  entrar no APP do Míster! ']) expect(ehAFraseDaEntrada(t)).toBe(true);
    for (const t of ['quero entrar no app do mister e saber quanto vendi', 'quero entrar', '', null]) expect(ehAFraseDaEntrada(t)).toBe(false);
  });

  it('o resumo do código muda com o pedido e com o segredo', () => {
    const r = resumoDoCodigo('a', '123456', 's');
    expect(mesmoResumo(r, resumoDoCodigo('a', '123456', 's'))).toBe(true);
    for (const outro of [resumoDoCodigo('b', '123456', 's'), resumoDoCodigo('a', '123457', 's'), resumoDoCodigo('a', '123456', 't'), '', null]) expect(mesmoResumo(outro, r)).toBe(false);
  });

  it('a mensagem do WhatsApp traz o código e pede para não passar a ninguém', () => {
    expect(TEXTOS_DO_APP.codigo('004217')).toMatch(/^\*004217\*.*10 minutos.*Não passe a ninguém/);
    expect(TEXTOS_DO_APP.codigoErrado(1)).toContain('Resta 1 tentativa');
  });

  it('o modelo de código vai à Meta no formato dela: sem texto nosso, e o código no corpo e no botão', () => {
    expect(pedidoDeAprovacao(MODELO_DO_CODIGO)).toEqual({
      name: 'mister_codigo_do_app', language: 'pt_BR', category: 'AUTHENTICATION', message_send_ttl_seconds: 600,
      components: [
        { type: 'BODY', add_security_recommendation: true }, { type: 'FOOTER', code_expiration_minutes: 10 },
        { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copiar código' }] },
      ],
    });
    const parameters = [{ type: 'text', text: '482917' }];
    expect(mensagemDoCodigoPeloModelo(MODELO_DO_CODIGO, '5521955550101', '482917')).toEqual({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: '5521955550101', type: 'template',
      template: { name: 'mister_codigo_do_app', language: { code: 'pt_BR' }, components: [{ type: 'body', parameters }, { type: 'button', sub_type: 'url', index: '0', parameters }] },
    });
  });
});

describe('a chave do celular', () => {
  it('só a curva P-256 inteira; outra curva, lixo e a chave particular são recusados', () => {
    const { privateKey, spki } = par('prime256v1');
    expect(chaveDoCelular(spki)).toBe(spki);
    expect(chaveDoCelular(spki.replace(/(.{20})/g, '$1\n'))).toBe(spki);
    const particular = (privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer).toString('base64');
    for (const k of [par('secp256k1').spki, par('secp384r1').spki, particular, `${spki}!`, spki.slice(0, 90), '', null, {}]) expect(chaveDoCelular(k)).toBeNull();
  });

  it('a assinatura vale para aquele celular e aquele desafio, e para nenhum outro', () => {
    const { privateKey, spki } = par('prime256v1');
    const a = sign('sha256', Buffer.from(oQueOCelularAssina('id', 'desafio')), privateKey).toString('base64');
    expect(assinaturaVale(spki, 'id', 'desafio', a)).toBe(true);
    for (const [k, id, d, s] of [[par('prime256v1').spki, 'id', 'desafio', a], [spki, 'outro', 'desafio', a], [spki, 'id', 'outro', a], [spki, 'id', 'desafio', 'lixo'], ['lixo', 'id', 'desafio', a]])
      expect(assinaturaVale(k, id, d, s)).toBe(false);
  });

  it('o nome do celular chega limpo e curto', () => {
    expect(lerCelular({ nome: ' Galaxy\u0000 <b>S23</b>\n', sistema: 'android', versao: '1.0.0+1' })).toEqual({ nome: 'Galaxy b S23 /b', sistema: 'android', versao: '1.0.0+1' });
    expect(lerCelular({ sistema: 'ios', versao: 'a b' })).toEqual({ nome: 'iPhone', sistema: 'ios', versao: null });
    expect(lerCelular({ nome: 'x', sistema: 'windows' })).toBeNull();
  });
});

describe('a porta', () => {
  it('só as rotas do aplicativo, sem atalho pelo caminho', () => {
    for (const url of ['/api/v1/mister/app/eu', '/api/v1/mister/app/inicio?loja=../x', '/api/v1/mister/app']) expect(rotaDoAppDoMister({ originalUrl: url })).toBe(true);
    for (const url of ['/api/v1/mister/aparelho', '/api/v1/mister/app/../para-voce', '/api/v1/mister/app/%2E%2E/x', '/api/v1/mister/app/..%2fx', '/mister/app/eu', '/api/v1/x?y=/api/v1/mister/app/eu', ''])
      expect(rotaDoAppDoMister({ originalUrl: url })).toBe(false);
  });

  it('nasce desligado, e no computador da loja nunca liga', () => {
    const antes = { ...process.env };
    try {
      delete process.env.APP_DO_MISTER;
      delete process.env.EDGE_MODE;
      expect(appDoMisterLigado()).toBe(false);
      process.env.APP_DO_MISTER = '1';
      expect(appDoMisterLigado()).toBe(true);
      process.env.EDGE_MODE = 'true';
      expect(appDoMisterLigado()).toBe(false);
    } finally {
      process.env = antes;
    }
  });
});

describe('a tela inicial', () => {
  it('a loja que saiu e o valor desconhecido voltam ao padrão', () => {
    expect(ajustesDe({ lojaAoAbrir: 'x', favoritas: ['a', 'x', 'a', 3], tema: 'roxo', letra: 'maior' }, ['a', 'b'], true)).toEqual({ lojaAoAbrir: null, favoritas: ['a'], tema: 'celular', letra: 'maior' });
    expect(ajustesDe({ lojaAoAbrir: 'todas' }, ['a'], false).lojaAoAbrir).toBeNull();
    expect(ajustesDe(null, [], false)).toEqual({ lojaAoAbrir: null, favoritas: [], tema: 'celular', letra: 'normal' });
  });

  it('compara o mesmo trecho da semana passada, também na madrugada de quem fecha tarde', () => {
    expect(trechosAteAgora('2027-01-02', '2027-01-02', '22:15', 0)).toEqual({
      agora: { de: '2027-01-02 00:00:00', ate: '2027-01-02 22:15:59' }, antes: { de: '2026-12-26 00:00:00', ate: '2026-12-26 22:15:59' },
    });
    // 1h da manhã de domingo ainda é a noite de sábado.
    expect(trechosAteAgora('2027-01-02', '2027-01-03', '01:00', 6)).toEqual({
      agora: { de: '2027-01-02 06:00:00', ate: '2027-01-03 01:00:59' }, antes: { de: '2026-12-26 06:00:00', ate: '2026-12-27 01:00:59' },
    });
    expect([aMesmaNoitePassada('2026-12-26'), aMesmaNoitePassada('2026-12-27'), aMesmaNoitePassada('2026-12-30')]).toEqual(['sábado passado', 'domingo passado', 'quarta passada']);
  });

  it('a frase é a conclusão do cartão', () => {
    const antes = { rotulo: 'sábado passado até 22h', vendas: 40, centavos: 200_000 };
    expect(vendasNaTela({ ate: '22h', vendas: 42, centavos: 213_050, verValores: true, antes })).toMatchObject({ situacao: 'ok', frase: 'R$ 2.130,50 em 42 pedidos até 22h', comparacao: { diferencaCentavos: 13_050 } });
    expect(vendasNaTela({ ate: '9h', vendas: 0, centavos: 0, verValores: true, antes: null }).frase).toBe('Nenhuma venda até 9h');
    expect(vendasNaTela({ ate: '9h', vendas: 1, centavos: 5_000, verValores: false, antes })).toEqual({ situacao: 'sem_valores', frase: '1 pedido até 9h', ateAsHoras: '9h', vendas: 1, centavos: null, comparacao: null });
  });

  it('o caixa e as perguntas prontas', () => {
    const d = new Date('2027-01-02T21:05:00Z');
    expect(horaFalada(d)).toBe('18h05');
    expect(turnoNaTela(0, null).frase).toBe('Nenhum caixa aberto agora');
    expect(turnoNaTela(1, d).frase).toBe('Caixa aberto desde 18h05');
    expect(turnoNaTela(3, d).frase).toBe('3 caixas abertos, o primeiro desde 18h05');
    expect(sugestoesDoInicio({ presidente: true, vendas: true, escala: true, estoque: true })).toHaveLength(3);
    expect(sugestoesDoInicio({ presidente: false, vendas: false, escala: true, estoque: false })).toEqual(['Quem trabalha hoje?']);
  });
});
