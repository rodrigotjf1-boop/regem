import { randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { AjustesDto, ChaveDto, CobrarDto, ConfirmarContatoDto, MudarPessoaDto, OutroLinkDto, PessoaNovaDto } from './dto/pacote.dto';
import { fraseDoRecado, fraseDosCodigos } from './pacote-pessoas.service';
import { NAO_SAIU, porQueNaoSaiu } from './pacote-whatsapp.service';
import { pacoteDisponivel } from './pacote.comum';
import { codigoDigitado, codigoDoContato, ehEndereco, enderecoDe, mesmoResumo, novoCodigoDaPagina, resumoDoCodigo, urlDoPacote } from './pacote.link';
import { deixaDeVer, lerEmail, lerNome, lerWhatsapp, mudaAlgo, oQueMuda, pedePin, situacaoDoContato, type Contato } from './pacote.pessoas';
import { avisoDaTroca, emailDaCobranca, emailDaCorrecao, emailDeOutroLink, emailDoContato, emailDoMes, textoDaCobranca, whatsappDoCodigo, whatsappDoContato } from './pacote.recados';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUEM RECEBE O PACOTE, O LINK, OS CÓDIGOS E O QUE O REGEM ESCREVE: as contas puras. O caminho inteiro está em `pacote-pessoas-pg.spec.ts`.

const recusado = (f: () => unknown): string => {
  try {
    f();
  } catch (e: any) {
    return e?.response?.code ?? String(e);
  }
  return 'passou';
};
const RITA: Contato = { nome: 'Rita Moraes', cuida: 'fiscal', email: 'rita@contabilhorizonte.exemplo', whatsapp: '5521555550142' };

describe('o contato de quem recebe', () => {
  it('o nome, o e-mail e o WhatsApp entram limpos, e o que não é um deles é recusado com o motivo', () => {
    expect([lerNome('  Rita   Moraes '), lerEmail(' Rita@ContabilHorizonte.exemplo '), lerWhatsapp('(21) 5555-0142')]).toEqual(['Rita Moraes', 'rita@contabilhorizonte.exemplo', '552155550142']);
    for (const v of ['', ' R ', null, 7]) expect([v, recusado(() => lerNome(v))]).toEqual([v, 'NOME_INVALIDO']);
    for (const v of ['', 'rita', 'rita@', 'rita@x', 'rita@a.b, paulo@a.b', null, `${'r'.repeat(170)}@a.exemplo`]) expect([v, recusado(() => lerEmail(v))]).toEqual([v, 'EMAIL_INVALIDO']);
    for (const v of ['', '5555', 'abc', null]) expect([v, recusado(() => lerWhatsapp(v))]).toEqual([v, 'WHATSAPP_INVALIDO']);
  });

  it('só o nome muda sem PIN; para onde vai e o que a pessoa abre, com ele', () => {
    const muda = (x: Partial<Contato>) => oQueMuda(RITA, { ...RITA, ...x });
    expect([mudaAlgo(muda({})), mudaAlgo(muda({ nome: 'Rita M. Moraes' }))]).toEqual([false, true]);
    expect([muda({ nome: 'Rita M. Moraes' }), muda({ cuida: 'tudo' }), muda({ email: 'outra@a.exemplo' }), muda({ whatsapp: '5521555550143' })].map(pedePin)).toEqual([false, true, true, true]);
    // Quem passa a ver tudo não perde nada do link que já tem; os outros dois casos perdem.
    expect([deixaDeVer('fiscal', 'tudo'), deixaDeVer('tudo', 'fiscal'), deixaDeVer('fiscal', 'folha'), deixaDeVer('folha', 'folha')]).toEqual([false, true, true, false]);
  });

  it('em que pé o contato está: conferido, esperando, venceu ou parou nos cinco erros', () => {
    const c = (x: Partial<{ venceu: boolean; erros: boolean }> = {}) => ({ venceu: false, erros: false, ...x });
    const em = (confirmadoEm: Date | null, conferencia: ReturnType<typeof c> | null) => situacaoDoContato({ confirmadoEm, conferencia });
    expect([em(new Date(), null), em(null, c()), em(null, c({ venceu: true })), em(null, c({ erros: true, venceu: true })), em(null, null)]).toEqual(['conferido', 'esperando', 'venceu', 'parou', 'venceu']);
  });
});

describe('o endereço e os códigos', () => {
  const antes = process.env.SEGREDOS_CHAVE;
  beforeAll(() => void (process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64')));
  afterAll(() => {
    if (antes === undefined) delete process.env.SEGREDOS_CHAVE;
    else process.env.SEGREDOS_CHAVE = antes;
  });

  it('o endereço se refaz do id, tem 32 letras e muda com a chave deste servidor', () => {
    const id = randomUUID();
    const e = enderecoDe(id);
    expect([ehEndereco(e), e.length, enderecoDe(id) === e, enderecoDe(randomUUID()) === e, urlDoPacote(e).endsWith(`/k/${e}`)]).toEqual([true, 32, true, false, true]);
    const chave = process.env.SEGREDOS_CHAVE;
    process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
    expect(enderecoDe(id)).not.toBe(e);
    process.env.SEGREDOS_CHAVE = chave;
  });

  it('os dois códigos têm seis números e nenhum sai do outro nem do endereço; o da página é sorteado', () => {
    const ids = Array.from({ length: 200 }, () => randomUUID());
    const pares = ids.map((id) => [codigoDoContato(id, 'email'), codigoDoContato(id, 'whatsapp')]);
    expect(pares.flat().every((c) => /^\d{6}$/.test(c))).toBe(true);
    expect(pares.filter(([a, b]) => a === b).length).toBeLessThan(3);
    expect(new Set(pares.map(([a]) => a)).size).toBeGreaterThan(190);
    expect(new Set(Array.from({ length: 200 }, novoCodigoDaPagina)).size).toBeGreaterThan(190);
    // O resumo leva o endereço junto: o mesmo código em dois links não dá o mesmo resumo.
    expect([mesmoResumo(resumoDoCodigo('a', '000123'), resumoDoCodigo('a', '000123')), mesmoResumo(resumoDoCodigo('a', '000123'), resumoDoCodigo('b', '000123')), mesmoResumo('a', 'ab')]).toEqual([true, false, false]);
  });

  it('o código vale como a pessoa digita, com espaço ou hífen; outra coisa não é um código', () => {
    expect(['481 205', ' 481-205 ', '481205'].map(codigoDigitado)).toEqual(['481205', '481205', '481205']);
    expect(['48120', '4812055', 'abc123', '', null, 481205, ['481205']].map(codigoDigitado)).toEqual([null, null, null, null, null, null, null]);
  });
});

describe('o que o Regem escreve ao escritório', () => {
  const HOJE = '2027-01-05';
  const base = { nome: 'Rita Moraes', empresa: 'Burger da Praça', mes: '2026-12', url: 'https://app.exemplo/k/ENDERECO', final: '42', valeAte: '2027-01-12', hoje: HOJE };
  const contato = { ...base, recebe: 'notas emitidas, notas de compra e vendas', codigo: '481205' };

  it('o convite leva o código do e-mail e a página, e diz por onde veio o outro; o do WhatsApp não leva o endereço', () => {
    const e = emailDoContato(contato);
    expect(e.assunto).toBe('Confirme o seu contato com Burger da Praça');
    expect(e.texto).toContain('Olá, Rita. Burger da Praça vai mandar o pacote do mês pelo Regem e escolheu você para receber notas emitidas, notas de compra e vendas.');
    expect(e.texto).toContain('digite os dois códigos: o deste e-mail e o que foi ao seu WhatsApp, de final 42.');
    expect(e.texto).toContain('Código deste e-mail: 481205');
    expect(e.texto).toContain('Abrir a página: https://app.exemplo/k/ENDERECO');
    expect(e.texto).toContain('A página vale até terça, 12/01.');
    const w = whatsappDoContato({ ...base, codigo: '930114' });
    expect(w).toBe('Olá, Rita. 930114 é o código do WhatsApp para confirmar o seu contato com Burger da Praça. Digite na página que foi ao seu e-mail. Se não foi você que pediu, ignore.');
    expect([w.includes('ENDERECO'), w.includes('481205'), e.texto.includes('930114'), e.html.includes('930114')]).toEqual([false, false, false, false]);
  });

  it('nome de empresa e de pessoa são texto: nada vira código da página, link nem linha nova', () => {
    const e = emailDoContato({ ...contato, empresa: '<img src=x onerror=alert(1)> Burger https://golpe.exemplo/x', nome: 'Rita\nBcc: outro@a.exemplo' });
    expect(e.html).not.toMatch(/<img|onerror=alert\(1\)>/);
    expect([e.html, e.texto, e.assunto].some((t) => t.includes('golpe.exemplo'))).toBe(false);
    expect(e.assunto).not.toMatch(/[\r\n]/);
    expect(e.texto.startsWith('Olá, Rita. ')).toBe(true);
  });

  it('o mês diz as partes que vão e, à parte, a que ainda não está ligada', () => {
    const e = emailDoMes({ ...base, partes: 'ponto e faltas e mudanças da equipe', semLigar: 'gorjeta' });
    expect(e.assunto).toBe('Pacote de dezembro de Burger da Praça');
    expect(e.texto).toContain('O pacote de dezembro de 2026 está na sua página: ponto e faltas e mudanças da equipe.');
    expect(e.texto).toContain('Ainda não vai pelo Regem: gorjeta.');
    expect(e.texto).toContain('Ao abrir, a página pede um código, que vai ao seu WhatsApp, de final 42. Ela vale até terça, 12/01 e abre até 10 vezes. Depois de conferir, toque em "Recebi".');
    expect(emailDoMes({ ...base, partes: 'vendas', semLigar: null }).texto).not.toContain('Ainda não vai');
  });

  it('o outro link, a correção e a cobrança dizem o que mudou, sem código nenhum', () => {
    expect(emailDeOutroLink(base).texto).toContain('Aqui está o link novo do pacote de dezembro. O anterior não abre mais.');
    expect(emailDaCorrecao({ ...base, linhas: 1 }).texto).toContain('1 linha mudou depois do envio de dezembro. A página mostra o antes e o depois, e o resto está como você recebeu.');
    expect(emailDaCorrecao({ ...base, linhas: 3 }).texto).toContain('3 linhas mudaram');
    expect(textoDaCobranca({ nome: 'Rita Moraes', mes: '2026-12', desde: HOJE, correcao: false })).toBe(
      'Olá, Rita. O pacote de dezembro está na sua página desde 05/01. Pode conferir e tocar em "Recebi"? Se faltar algo, escreva por lá mesmo.',
    );
    expect(textoDaCobranca({ nome: 'Rita Moraes', mes: '2026-12', desde: HOJE, correcao: true })).toContain('A correção de dezembro está na sua página desde 05/01. Pode conferir e tocar em "Recebi a correção"?');
    const cobranca = (vale: boolean) => emailDaCobranca({ ...base, texto: 'O texto do presidente.', vale }).texto;
    expect(cobranca(true)).toContain('O texto do presidente.\n\nA página vale até terça, 12/01.');
    expect(cobranca(false)).toContain('O link venceu. Abra a página e toque em "Pedir outro link".');
    for (const e of [emailDoMes({ ...base, partes: 'vendas', semLigar: null }), emailDeOutroLink(base), emailDaCorrecao({ ...base, linhas: 1 })]) expect(e.texto).not.toMatch(/\b\d{6}\b/);
    expect(whatsappDoCodigo({ empresa: base.empresa, mes: base.mes, codigo: '481205' })).toBe(
      '481205 é o código para abrir o pacote de dezembro de Burger da Praça. Ele vale por 10 minutos. Se não foi você que pediu, ignore: a página não abre sem ele.',
    );
  });

  it('o aviso da troca vai ao endereço antigo e não diz qual é o novo', () => {
    const em = new Date('2027-01-05T14:00:00Z');
    const trocou = avisoDaTroca({ nome: 'Rita Moraes', empresa: 'Burger da Praça', saiu: false, em, hoje: HOJE });
    expect(trocou.texto).toContain('Burger da Praça trocou, em terça, 05/01, às 11:00, o contato que recebe o pacote do contador. Os próximos vão para o contato novo.');
    expect(trocou.texto).toContain('Não esperava por isto? Fale com a loja pelo telefone que você já tem.');
    expect(trocou.whatsapp).toContain('trocou, em terça, 05/01, às 11:00');
    expect(avisoDaTroca({ nome: 'Rita', empresa: 'Burger da Praça', saiu: true, em, hoje: HOJE }).texto).toContain('tirou você, em terça, 05/01, às 11:00, da lista de quem recebe o pacote do contador.');
  });
});

describe('por que a mensagem não saiu', () => {
  it('"não sei se foi" só quando ela pode ter saído; o número e a falta de WhatsApp são ditos', () => {
    const por = (e: unknown) => porQueNaoSaiu(e) as any;
    expect(por(new NotFoundException('Cardápio não configurado.'))).toEqual({ situacao: 'recusado', porque: 'sem_whatsapp' });
    for (const m of ['Número inválido.', 'Falha ao enviar (400): {"exists":false}', 'Falha ao enviar (400): [{"jid":"x","exists": false}]']) expect(por(new BadRequestException(m)).porque).toBe('numero');
    for (const m of ['Falha ao enviar (sem resposta): ', 'Falha ao enviar (504): ', 'Falha ao enviar (502): x']) expect(por(new BadRequestException(m))).toEqual({ situacao: 'nao_sei', porque: 'nao_respondeu' });
    expect(por(new BadRequestException('Falha ao enviar (401): x'))).toEqual({ situacao: 'recusado', porque: 'recusado' });
  });

  it('a frase diz o que não saiu e nunca promete o que não aconteceu', () => {
    expect(fraseDoRecado({ canal: 'email', situacao: 'mandado', porque: null })).toBeNull();
    expect(fraseDoRecado({ canal: 'email', situacao: 'na_fila', porque: 'nao_respondeu' })).toBe('O e-mail ainda não saiu. O Regem tenta de novo sozinho.');
    expect(fraseDoRecado({ canal: 'email', situacao: 'desistiu', porque: 'recusado' })).toBe('O e-mail não saiu. Confira o endereço e mande de novo.');
    // A caminho, na primeira vez ou na seguinte: ainda não é uma falha.
    for (const x of [{ situacao: 'na_fila', porque: null }, { situacao: 'mandando', porque: null }, { situacao: 'mandando', porque: 'nao_respondeu' }] as const) {
      expect([fraseDoRecado({ canal: 'email', ...x }), fraseDoRecado({ canal: 'whatsapp', ...x })]).toEqual(['O e-mail está saindo.', 'O WhatsApp está saindo.']);
    }
    expect(fraseDoRecado({ canal: 'whatsapp', situacao: 'desistiu', porque: 'numero' })).toBe(NAO_SAIU.numero);
    expect(fraseDoRecado({ canal: 'whatsapp', situacao: 'nao_se_sabe', porque: 'nao_respondeu' })).toBe(NAO_SAIU.nao_respondeu);
    const saiu = [{ canal: 'email', situacao: 'mandado', frase: null }, { canal: 'whatsapp', situacao: 'mandado', frase: null }] as const;
    expect(fraseDosCodigos(saiu, null)).toBe('Códigos mandados. O contato vale quando os dois forem digitados.');
    expect(fraseDosCodigos(saiu, 'avisado')).toBe('Códigos mandados ao contato novo. O antigo foi avisado.');
    expect(fraseDosCodigos(saiu, 'ainda_nao')).toBe('Códigos mandados ao contato novo. O aviso ao antigo ainda não saiu, e o Regem tenta de novo sozinho.');
    expect(fraseDosCodigos([saiu[0], { canal: 'whatsapp', situacao: 'desistiu', frase: NAO_SAIU.numero }], 'avisado')).toBe(NAO_SAIU.numero);
  });
});

describe('a porta', () => {
  const lida = (classe: any, corpo: unknown): string => recusado(() => lerPelaPorta(classe, corpo));
  const nova = { chave: randomUUID(), cuida: 'fiscal', nome: 'Rita', email: 'r@a.exemplo', whatsapp: '21555550142', pin: '730951' };

  it('só os campos da tela, cada um com o valor dele; o campo em branco (nulo) é recusado', () => {
    expect([lida(PessoaNovaDto, nova), lida(AjustesDto, { versao: 0 }), lida(AjustesDto, { versao: 3, compra: false, validade: 15 }), lida(MudarPessoaDto, { versao: 1, nome: 'Rita' })]).toEqual(['passou', 'passou', 'passou', 'passou']);
    const ruins: [any, unknown][] = [
      [AjustesDto, { versao: 1, compra: null }], [AjustesDto, { versao: 1, compra: 'sim' }], [AjustesDto, { versao: 1, validade: 8 }], [AjustesDto, { versao: 1, validade: null }], [AjustesDto, { versao: 1, cobranca: '7' }],
      [AjustesDto, { versao: 1, diaDeMontar: 4 }], [AjustesDto, { versao: 1, regime: '' }], [AjustesDto, { versao: '1' }], [AjustesDto, {}], [AjustesDto, { versao: 1, tenantId: 'x' }],
      [PessoaNovaDto, { ...nova, cuida: 'geral' }], [PessoaNovaDto, { ...nova, chave: 'abc' }], [PessoaNovaDto, { ...nova, pin: undefined }], [PessoaNovaDto, { ...nova, confirmado: true }], [PessoaNovaDto, { ...nova, email: null }],
      [MudarPessoaDto, { versao: 1, cuida: null }], [MudarPessoaDto, { nome: 'Rita' }], [ConfirmarContatoDto, { codigoEmail: '481205' }], [ConfirmarContatoDto, { codigoEmail: 481205, codigoWhatsapp: '930114' }],
    ];
    for (const [classe, corpo] of ruins) expect([corpo, lida(classe, corpo)]).toEqual([corpo, 'CORPO_INVALIDO']);
  });

  it('o id que o Regem gera pela chave passa (ERR-1015), e o texto que não é um id continua recusado', () => {
    // Um id de `uuidDeChave` não tem a versão nem a variante que a forma estrita exige.
    const daChave = 'd41d8cd9-8f00-b204-e980-0998ecf8427e';
    const chave = randomUUID();
    const campos: [any, object, string][] = [
      [PessoaNovaDto, nova, 'chave'], [ChaveDto, {}, 'chave'], [OutroLinkDto, { chave, partes: ['ponto'] }, 'pessoaId'], [CobrarDto, { chave, texto: 'Pode conferir?' }, 'pessoaId'],
    ];
    for (const [classe, corpo, campo] of campos) {
      const respostas = [daChave, randomUUID(), 'abc', 'zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz', '', null].map((v) => lida(classe, { ...corpo, [campo]: v }));
      expect([classe.name, ...respostas]).toEqual([classe.name, 'passou', 'passou', ...Array(4).fill('CORPO_INVALIDO')]);
    }
  });

  it('nasce desligado: só a variável do serviço liga, e nunca no servidor da loja', () => {
    const com = (env: NodeJS.ProcessEnv) => pacoteDisponivel(env);
    expect([com({}), com({ PACOTE_DO_CONTADOR: '0' }), com({ PACOTE_DO_CONTADOR: '1' }), com({ PACOTE_DO_CONTADOR: ' Sim ' }), com({ PACOTE_DO_CONTADOR: '1', EDGE_MODE: 'true' })]).toEqual([false, false, true, true, false]);
  });
});
