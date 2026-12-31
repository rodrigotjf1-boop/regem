import type { Anuncio } from './anuncio.leitura';
import {
  aCampanhaMarcada, aCampanhaNaConversa, acharCampanha, aEscrita, aPropostaNoAviso, asPropostasNaConversa, aVerbaNoAviso, campanhaMostrada, custoDoPedidoDito, FALA_DE_UMA_CAMPANHA,
  gastaMaisDoQueTraz, lerPerguntaDasCampanhas, oAnuncioNaConversa, oQueEuFaria, oQueResponder, osResultadosDaPergunta, porQueAgora, porQueNaoVai, qualMandar,
} from './campanhas-na-conversa';
import { oQueALeiNaoDeixa, oQueSegura } from './o-que-a-lei-nao-deixa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A CONVERSA DIZ DAS CAMPANHAS (CV5), sem banco e sem IA. Os números entram prontos, como a tela os traz: aqui se confere o que vai, para quem vai e
// as frases. A conversa inteira, com o banco, está em `mister/campanhas-no-mister-pg.teste-spec.ts`.

const HOJE = '2027-04-12';
const semNbsp = (s: string): string => s.replace(/\u00a0/g, ' ');
const tudo = (o: unknown): string => semNbsp(JSON.stringify(o));

const TERCA = {
  id: 'p1', de: 'proposta', numero: 4, sit: 'pedir', motivo: 'dia_fraco', nome: 'Terça do X-Bacon', lojaId: 'c', loja: 'Loja Centro', quando: { dia: '2027-04-13', hora: '17:30' }, quantos: 212,
  escritaPor: null, pedidaPor: null, porque: { fraco: { diaDaSemana: 2, queda: 22, semanas: 6 } }, sorteia: true, mudou: null, parou: null, custo: 6820,
} as any;
const SORTEIO = { ...TERCA, id: 'p2', numero: 5, sit: 'segurada', motivo: 'escrita', nome: 'Sorteio do combo', loja: null, lojaId: null, escritaPor: 'Gil', porque: {}, quantos: null, custo: undefined } as any;
const COSTELA = { ...TERCA, id: 'p3', numero: 3, sit: 'mandada', nome: 'Quinta da costela', quando: { dia: '2027-04-08', hora: '17:30' }, quantos: 180, custo: 5791 } as any;
const AVULSA = { ...COSTELA, id: 'a1', de: 'campanha', numero: null, nome: 'Dia das Crianças' } as any;
const OFICIAL = { caminho: 'oficial', modelo: 'aprovado' } as any;
const tela = (o: Record<string, unknown> = {}): any => ({
  hoje: HOJE, mudaOTeto: true, semTeto: false, chegou: false, volta: '2027-05-01', whatsapp: OFICIAL, lojas: [{ id: 'c', nome: 'Loja Centro' }, { id: 'n', nome: 'Loja Norte' }],
  ajustes: { diasEntreOfertas: 7, pctSemReceber: 20 }, teto: { centavos: 30000, saiu: 12450, marcado: 0, cabe: 17550, comAsPropostas: { sobra: 10730 } }, campanhas: [COSTELA, SORTEIO, TERCA], ...o,
});
const aberta = (o: Record<string, unknown> = {}): any => ({
  ...TERCA, versao: 2, mensagem: 'Terça é dia de X-Bacon por R$ 26,90 no nosso cardápio.', publico: 'Quem já pediu X-Bacon', publicoDias: 90, passou: false, lei: null, medida: null,
  quem: { combinam: 284, sairam: 4, semIdade: 0, oferta: 15, diasEntreOfertas: 7, naoCabem: 0, controle: 53, recebem: 212 }, conta: { mensagens: 6820, sePagaCom: 6, pedido: { sobra: 1151 } }, ...o,
});
/** O que só o presidente pode receber não vem na tela do gerente. */
const DO_GERENTE = tela({ mudaOTeto: false, teto: undefined, campanhas: [{ ...TERCA, custo: undefined }, SORTEIO] });

describe('as propostas na conversa', () => {
  it('o presidente recebe o teto e o custo; a que espera vem primeiro, e a que já saiu, por último', () => {
    const d: any = asPropostasNaConversa(tela());
    expect(tudo(d.teto)).toBe('{"doMes":"R$ 300,00","jaSaiu":"R$ 124,50","aindaCabe":"R$ 175,50","comAsPropostas":"com as que esperam, sobram R$ 107,30"}');
    expect(d.campanhas.map((c: any) => [c.numero, c.situacao])).toEqual([[4, 'esperando o presidente'], [5, 'segurada: a lei não deixa assim'], [3, 'já saiu']]);
    expect(semNbsp(d.campanhas[0].custo)).toBe('R$ 68,20');
    expect(d.campanhas[0]).toMatchObject({ sai: 'amanhã, terça, 13/04, às 17:30', pessoas: '212 pessoas', porque: 'Há 6 semanas, a terça da Loja Centro vende 22% menos que a segunda, a quarta e a quinta.' });
    // A segurada não tem custo nem público: ela não vai sair assim.
    expect(d.campanhas[1]).not.toHaveProperty('custo');
  });
  it('ao gerente não vai o teto, o custo nem a sobra, e a conversa sabe que eles não vieram', () => {
    const d = asPropostasNaConversa(DO_GERENTE);
    expect(tudo(d)).not.toMatch(/R\$|"teto"|"custo"/);
    expect(d.valores).toContain('só do presidente');
    expect(tudo(aCampanhaNaConversa(aberta({ custo: undefined, conta: null, mensagem: 'Terça tem X-Bacon.' }), HOJE, false))).not.toMatch(/R\$|sePagaCom|umPedidoDeixa|"custo"/);
  });
  it('as que passam do teto, o teto que chegou, sem teto e o que falta para sair: cada um com a frase', () => {
    const uma = (o: Record<string, unknown>): string => tudo(asPropostasNaConversa(tela(o)));
    expect(uma({ teto: { centavos: 30000, saiu: 29000, marcado: 0, cabe: 1000, comAsPropostas: { sobra: -5820 } } })).toContain('com as que esperam, faltam R$ 58,20: nem todas cabem');
    expect(uma({ chegou: true })).toContain('nada mais sai até sábado, 01/05, nem as automáticas');
    expect(uma({ semTeto: true, teto: null })).toContain('Quem escolhe é o presidente, na tela.');
    expect(uma({ whatsapp: { caminho: null, modelo: 'nao_enviado' } })).toContain('O número de marketing não está ligado');
    expect(uma({ whatsapp: { caminho: 'oficial', modelo: 'recusado' } })).toContain('A Meta recusou a mensagem');
    expect(uma({ campanhas: [] })).toContain('Nenhuma campanha esperando agora.');
    expect(uma({ campanhas: Array.from({ length: 15 }, (_, i) => ({ ...TERCA, id: `x${i}`, numero: i + 10 })) })).toContain('Há mais 3 na tela.');
  });
  it('por que agora: a sobra com a unidade, a data com o que vendeu, e quem escreveu ou pediu', () => {
    const p = (porque: any, o: any = {}): string => semNbsp(porQueAgora({ porque, motivo: null, escritaPor: null, pedidaPor: null, loja: 'Loja Centro', ...o }, HOJE));
    expect(p({ sobra: { item: 'Batata palito', unidade: 'kg', sobra: 18, vence: '2027-04-17' } })).toMatch(/^Vão sobrar 18 kg de batata palito, que vence sábado, 17\/04\.$/);
    expect(p({ data: { nome: 'Dia do Hambúrguer', dia: '2027-05-28', variacao: 0.4, vezes: 1 } })).toBe('Dia do Hambúrguer é sexta, 28/05. Na última vez, a loja vendeu 40% a mais.');
    expect([p({}, { motivo: 'pedida', pedidaPor: 'Gil' }), p({}, { motivo: 'escrita', escritaPor: 'Bruna' }), p({})]).toEqual(['Pedida por Gil.', 'Escrita por Bruna.', 'Escrita na loja.']);
  });
});

describe('qual campanha', () => {
  it('pelo número, pelo nome e sem dizer; o que não existe volta com as que existem', () => {
    expect(lerPerguntaDasCampanhas({ sobreCampanhas: 'tudo', qualCampanha: 7 })).toEqual({ assunto: 'propostas', qual: '' });
    for (const qual of ['4', 'nº 4', 'campanha 4', 'campanha nº 4.', 'a da terça', 'X-Bacon']) expect([qual, acharCampanha([COSTELA, SORTEIO, TERCA], qual).map((c: any) => c.id)]).toEqual([qual, ['p1']]);
    expect(oQueResponder(tela(), 'terça')).toEqual({ abrir: 'p1' });
    const nada: any = oQueResponder(tela(), 'milk-shake');
    expect([nada.dados.nota, nada.dados.campanhas.length]).toEqual(['Não achei uma campanha com "milk-shake". As que existem estão em campanhas.', 3]);
    expect((oQueResponder(tela({ campanhas: [TERCA, { ...TERCA, id: 'p9', numero: 9 }] }), 'terça') as any).dados.nota).toBe('Há mais de uma: nº 4, Terça do X-Bacon; nº 9, Terça do X-Bacon. Pergunte qual.');
  });
  it('mandar sem dizer qual é a única que espera; a segurada e a que já saiu se acham para dizer por que não vão; a avulsa, nunca', () => {
    expect(qualMandar(tela(), '')).toEqual({ abrir: 'p1' });
    expect([qualMandar(tela(), 'sorteio'), qualMandar(tela(), 'nº 3')]).toEqual([{ abrir: 'p2' }, { abrir: 'p3' }]);
    expect(qualMandar(tela({ campanhas: [AVULSA] }), 'crianças')).toEqual({ erro: expect.stringContaining('Não achei') });
    expect(qualMandar(tela({ campanhas: [SORTEIO] }), '')).toEqual({ erro: 'Nenhuma campanha está esperando agora.' });
    expect(qualMandar(tela({ campanhas: [TERCA, { ...TERCA, id: 'p9', numero: 9, nome: 'Quarta' }] }), '')).toEqual({ erro: expect.stringMatching(/^Há mais de uma: .*Pergunte qual\.$/) });
  });
});

describe('a campanha mostrada, antes do "enviar"', () => {
  it('a mensagem inteira, para quem, quanto custa, e a frase; o que fica na conversa não leva o texto dela', () => {
    const m = campanhaMostrada(aberta(), HOJE)!;
    expect(semNbsp(m.mensagem.texto)).toBe(
      [
        '*Campanha nº 4: Terça do X-Bacon*',
        'Para 212 pessoas, amanhã, terça, 13/04, às 17:30, na Loja Centro.\nCusta R$ 68,20. Ela se paga com 6 pedidos a mais.\nOutras 53 pessoas ficam sem receber, para medir se ela vendeu mesmo.',
        'Terça é dia de X-Bacon por R$ 26,90 no nosso cardápio.', 'Para mandar, escreva *enviar 4*. Depois vem o seu PIN.',
      ].join('\n\n'),
    );
    expect(m).toMatchObject({ propostaId: 'p1', numero: 4, versao: 2, quantos: 212, frase: 'enviar 4', loja: 'c', sai: 'amanhã, terça, 13/04, às 17:30' });
    expect(m.mensagem.memoria).not.toMatch(/26,90|R\$/);
    // É por estas palavras que o "enviar 4" seguinte volta para cá.
    for (const t of [m.mensagem.texto, m.mensagem.memoria, m.resumo]) expect(t).toMatch(FALA_DE_UMA_CAMPANHA);
    expect(semNbsp(m.resumo).split('\n')).toEqual([
      'Mandar a campanha nº 4: Terça do X-Bacon.', '• Para 212 pessoas, na Loja Centro', '• Sai amanhã, terça, 13/04, às 17:30', '• Custa R$ 68,20. Ela se paga com 6 pedidos a mais', '• "Terça é dia de X-Bacon por R$ 26,90 no nosso cardápio."',
    ]);
  });
  it('pela conexão por QR Code não há custo a dizer, e sem saber quanto um pedido deixa também não se promete', () => {
    expect(campanhaMostrada(aberta({ conta: { mensagens: 0, sePagaCom: null, pedido: null } }), HOJE)!.mensagem.texto).toContain('Pela conexão por QR Code, a Meta não cobra.');
    expect(semNbsp(campanhaMostrada(aberta({ conta: { mensagens: 6820, sePagaCom: null, pedido: null } }), HOJE)!.mensagem.texto)).toContain('Custa R$ 68,20.\n');
  });
  it.each([
    [{ sit: 'segurada' }, {}, /^Esta está segurada: a lei não deixa assim\./], [{ sit: 'mandada' }, {}, /^Esta não espera mais: já saiu\.$/], [{ passou: true }, {}, /^A hora desta campanha já passou\./],
    [{}, { semTeto: true }, /^Falta escolher o teto do mês/], [{ mudou: { tipo: 'preco', produto: 'X-Bacon', de: 2690, para: 2990 } }, {}, /^X-Bacon passou de R\$.26,90 para R\$.29,90: a mensagem precisa mudar antes/],
    [{ mudou: { tipo: 'fora', produto: null } }, {}, /^O prato desta mensagem não está à venda/], [{}, { whatsapp: { caminho: 'oficial', modelo: 'em_analise' } }, /^A Meta ainda está conferindo/],
    [{ quem: { ...aberta().quem, recebem: 0, naoCabem: 40 } }, {}, /^O teto do mês chegou, e esta campanha não cabe\./], [{ quem: { ...aberta().quem, recebem: 0 } }, {}, /^Ninguém pode receber esta campanha agora\.$/],
  ])('não vai agora: o motivo (%#)', (a, t, motivo) => {
    expect(porQueNaoVai(aberta(a), tela(t))).toMatch(motivo);
    expect(aPropostaNoAviso(aberta(a), tela(t))).toBeNull();
  });
  it('o aviso leva o porquê, o custo e o que digitar; marcada, diz quando sai e onde desistir', () => {
    expect(porQueNaoVai(aberta(), tela())).toBeNull();
    const a = aPropostaNoAviso(aberta(), tela())!;
    expect(a.titulo).toBe('Campanha nº 4: Terça do X-Bacon');
    expect(semNbsp(a.detalhe)).toBe(
      'Há 6 semanas, a terça da Loja Centro vende 22% menos que a segunda, a quarta e a quinta. Para 212 pessoas, amanhã, terça, 13/04, às 17:30, na Loja Centro. Custa R$ 68,20. Ela se paga com 6 pedidos a mais.\n\nPara mandar, escreva *enviar 4*. Depois vem o seu PIN.',
    );
    expect(aCampanhaMarcada({ quantos: 1 }, 'hoje, segunda, 12/04, às 17:30')).toBe('Marcada: sai hoje, segunda, 12/04, às 17:30, para 1 pessoa. Até lá, dá para desistir em Delivery › Marketing › Propostas.');
  });
});

describe('escrever uma campanha', () => {
  const escreve = (texto: string, o: Record<string, unknown> = {}): any => aEscrita(texto, (t) => ({ segura: oQueSegura(t)[0] ?? null, avisos: oQueALeiNaoDeixa(t).filter((a) => a.nivel === 'avisa') }), tela(o));
  it('o texto que a lei deixa se mostra, numa linha só; com uma loja só, ela é a da campanha', () => {
    expect(escreve('Quinta tem costela\nno bafo.')).toEqual({ que: 'mostrar', campanha: { texto: 'Quinta tem costela no bafo.', lojaId: null, loja: null, avisos: [] } });
    expect(escreve('Quinta tem costela no bafo.', { lojas: [{ id: 'c', nome: 'Loja Centro' }] }).campanha).toMatchObject({ lojaId: 'c', loja: 'Loja Centro' });
  });
  it.each([['curto', /^Falta o texto da campanha/], ['x'.repeat(301), /^O texto tem 301 letras, e cabem 300\./], ['Peça hoje e concorra ao sorteio de um combo.', /^Assim a lei não deixa mandar\.$/]])('não vira proposta (%#)', (texto, erro) => {
    expect(escreve(texto)).toEqual({ que: 'erro', dados: expect.objectContaining({ erro: expect.stringMatching(erro) }) });
  });
  it('sem o teto escolhido, nenhuma se monta', () => expect(escreve('Quinta tem costela no bafo.', { semTeto: true }).dados.erro).toContain('Falta escolher o teto do mês'));
});

describe('valeu a pena?', () => {
  const UMA = { id: 'r1', nome: 'Quinta da costela', loja: 'Loja Centro', dia: '2027-04-01', recebeu: { pessoas: 180, pediram: 20 }, ficouSem: { pessoas: 45, pediram: 5 }, aMais: 0, veredito: 'nao_vendeu', custo: 5791, sobrou: -5791, contaAte: null };
  const r = (o: Record<string, unknown> = {}): any => ({ hoje: HOJE, desde: '2027-01-12', veDinheiro: true, juntas: { campanhas: 2, em100Com: 11, em100Sem: 7, daParaDecidir: true, c: 120 }, campanhas: [UMA, { ...UMA, id: 'r2', nome: 'Páscoa', aMais: 15, veredito: 'valeu', sobrou: 9900 }], ...o });
  it('compara quem recebeu com quem ficou sem, e diz quando não vendeu nada a mais', () => {
    const d: any = osResultadosDaPergunta(r(), '');
    expect(d.juntas).toEqual({ campanhas: 2, deCada100: '11 pediram com a mensagem e 7 sem ela', daParaDecidir: 'sim: são 120 pessoas sem a mensagem, somando todas' });
    expect(d.campanhas[0]).toMatchObject({ comAMensagem: '20 de 180 pediram', semAMensagem: '5 de 45 pediram', aMais: 'nenhum pedido', resultado: 'não vendeu nada a mais' });
    expect((osResultadosDaPergunta(r(), 'páscoa') as any).campanhas.map((c: any) => c.campanha)).toEqual(['Páscoa']);
    expect(osResultadosDaPergunta(r(), 'natal').nota).toContain('Não achei');
  });
  it('com pouca gente é só uma pista; ao gerente vai a venda a mais, sem dinheiro e sem o veredito', () => {
    expect(tudo(osResultadosDaPergunta(r({ juntas: { campanhas: 1, em100Com: 11, em100Sem: 7, daParaDecidir: false, c: 12 } }), ''))).toContain('ainda não: são só 12 pessoas');
    const g = osResultadosDaPergunta(r({ veDinheiro: false, campanhas: [{ ...UMA, custo: undefined, sobrou: undefined }] }), '');
    expect(tudo(g)).not.toMatch(/R\$|"resultado"|"custo"|"sobrou"/);
    expect(tudo(g)).toContain('nenhum pedido');
  });
});

describe('o anúncio pago', () => {
  const STORIES: Anuncio = { nome: 'X-Bacon no stories', situacao: 'no_ar', desde: '2027-04-01', fim: '2027-04-30', link: 'https://liame.exemplo/a/1', verba: 60000, gasto: 28000, pedidos: 14, porPedido: 2000, dias: 11, acabaEm: '2027-04-24', sobraNoFim: -16364, porDia: 1684 };
  const deixa = { produto: 'X-Bacon', centavos: 1151 };
  it('o custo de cada pedido contra o que um pedido deixa, e o que o Regem faria', () => {
    expect(semNbsp(custoDoPedidoDito(STORIES, deixa))).toBe('Cada pedido custou R$ 20,00, mas deixa só R$ 11,51.');
    expect(semNbsp(oQueEuFaria(STORIES, deixa)!)).toBe('Eu trocaria a imagem e baixaria para R$ 16,84 por dia. Se em 7 dias não melhorar, pausaria.');
    expect(semNbsp(oQueEuFaria({ ...STORIES, porPedido: 900 }, deixa)!)).toBe('Eu baixaria para R$ 16,84 por dia: assim a verba chega ao fim.');
    expect(oQueEuFaria({ ...STORIES, porPedido: 900, acabaEm: null, porDia: null }, deixa)).toBeNull();
    // Sem saber quanto um pedido deixa, não se diz que ele gasta mais do que traz.
    expect([gastaMaisDoQueTraz(STORIES, null), gastaMaisDoQueTraz({ ...STORIES, pedidos: 0, porPedido: null }, null)]).toEqual([false, true]);
    expect(semNbsp(custoDoPedidoDito({ ...STORIES, pedidos: 0, porPedido: null }, deixa))).toBe('Gastou R$ 280,00, e nenhum pedido veio dele.');
    expect(custoDoPedidoDito({ ...STORIES, pedidos: null, porPedido: null }, deixa)).toBe('O Liame ainda não mandou quantos pedidos ele trouxe.');
  });
  it('o aviso da verba diz o dia, a loja, a conta e que quem muda é a pessoa; o que dura até o fim, parado ou já acabado não vira aviso', () => {
    const v = aVerbaNoAviso(STORIES, deixa, HOJE, 'Loja Centro')!;
    expect(v.titulo).toBe('A verba do anúncio "X-Bacon no stories" acaba no sábado, 24/04');
    expect(semNbsp(v.detalhe)).toBe(
      'Na Loja Centro, era para durar até sexta, 30/04. Cada pedido custou R$ 20,00, mas deixa só R$ 11,51.\n\nEu trocaria a imagem e baixaria para R$ 16,84 por dia. Se em 7 dias não melhorar, pausaria. Quem muda a verba e a imagem, ou pausa, é você, no Liame.',
    );
    for (const o of [{ acabaEm: null }, { situacao: 'pausada' as const }, { acabaEm: '2027-04-11' }, { fim: null }]) expect(aVerbaNoAviso({ ...STORIES, ...o }, deixa, HOJE)).toBeNull();
  });
  it('sem o Liame, sem a permissão, resumo velho e não li: nenhum vira "não há anúncio"; o gerente não recebe nada', () => {
    const com = (loja: Record<string, unknown>, o: Record<string, unknown> = {}): string =>
      tudo(oAnuncioNaConversa({ hoje: HOJE, anuncio: { naoLi: false, deixa, lojas: [{ id: 'c', nome: 'Loja Centro', situacao: 'recebendo', lidoEm: '2027-04-11', velho: false, anuncios: [], ...loja }], ...o } } as any));
    expect(com({ situacao: 'sem_liame', lidoEm: null })).toContain('ele não está ligado nesta loja');
    expect(com({ situacao: 'sem_permissao', lidoEm: null })).not.toContain('Nenhum anúncio');
    expect(com({ velho: true, anuncios: [{ ...STORIES, acabaEm: null }] })).toContain('O último resumo é antigo');
    expect(com({})).toContain('Nenhum anúncio no último resumo.');
    expect(com({}, { naoLi: true })).toContain('Não quer dizer que não haja anúncio');
    expect(oAnuncioNaConversa({ hoje: HOJE } as any)).toEqual({ valores: 'O anúncio pago é só do presidente.' });
    expect(com({ anuncios: [STORIES] })).toContain('O Regem só lê');
  });
});
