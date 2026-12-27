import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import type { AnexoDoCaso, CasoComConta, CasoLido, EnvioDoCaso, EventoDoCasoLido, PassosFeitos } from './caso-lido';
import {
  aDecisao, acoesDoCaso, asPerguntas, casoNaLoja, casoNosProximosDias, dicaDosPrazos, faixaDaGerencia, faixaDoCaso, faixaEmPedidos, faltamPassos, fraseDoEventoDoCaso, noDia, oQueEstavaNele,
  oQueOCasoPede, ondeOCasoEsta, osPassos, osPrazos, podeOPasso, porQuantoTempo, quantosFaltam, quemEQuantos, tituloDoQueTinha,
} from './caso.frases';
import { oRegistro } from './caso-registro';
import { aoAdvogado, comOsRascunhos, comoEleEscreveu, oQueVaiADms, osRascunhos } from './caso-textos';
import { faixaDoDesenho, listaDoDesenho, noDesenho, pecasDoDesenho, quadroDoDesenho, semMarcas } from './prototipo.teste-spec';
import { Alcance, OQueHouve, PERGUNTAS, SEM_ALCANCE, eventosDoCaso, prazosDoCaso, situacaoDoCaso } from './vazamento.regras';

// OS TEXTOS DO CASO DE VAZAMENTO contra o próprio desenho (`mockups/regem-dados-da-loja.html`, aba "Vazou", nos três momentos dele). Onde a frase
// daqui é outra de propósito, a troca está escrita na prova, com o motivo. Depois, os casos que o desenho não tem.

const HOJE = noDesenho<string>('HOJE');
const SP = 'America/Sao_Paulo';
type VazDoDesenho = Record<'foi' | 'soube' | 'fechou', [string, string]> & { clientes: number; conversas: number; saude: number; avisou: string; perdidos: number };
const VAZ = noDesenho<VazDoDesenho>('VAZ');
const quando = ([dia, hora]: readonly string[]): Date => instanteDoRelogio(`${dia}T${hora}`, SP)!;

/** O alcance do desenho: o que o acesso de quem usava mostrava. */
const ALCANCE: Alcance = { ...SEM_ALCANCE, grupos: ['clientes', 'conversas'], clientes: VAZ.clientes, conversas: VAZ.conversas, saude: VAZ.saude };
/** O caso do desenho, no formato do servidor. Quem usava não tinha PIN, e o aparelho não era pareado: por isso são cinco passos. */
function umCaso(d: Partial<CasoLido> = {}, hoje = HOJE, feriados: string[] = []): CasoComConta {
  const c: CasoLido = {
    id: 'c1', tenantId: 'e1', numero: 52, versao: 1, lojaId: 'norte', loja: 'Loja Norte', fuso: SP, oQue: 'aparelho', aparelho: 'celular', como: 'furtado', descricao: null,
    foiEm: quando(VAZ.foi), soubeEm: quando(VAZ.soube), soubeDia: VAZ.soube[0], usavaId: 'paulo', usavaNome: 'Paulo Lima', usavaPin: null, equipamentoId: null, equipamentoNome: null, equipamentoTipo: null,
    whatsappNele: true, fotosNele: null, alcance: ALCANCE, respostas: {}, decisao: null, decididoDia: null, decididoPor: null, decididoPorNome: null, motivo: null, quemAjudou: null,
    avisouPessoasDia: null, receberam: null, avisouPor: null, avisouAnpdDia: null, anpdNumero: null, declarouDia: null, completouDia: null, criadoPor: 'nilo', criadoPorNome: 'Nilo Prado',
    criadoEm: quando(VAZ.soube), ...d,
  };
  const prazos = prazosDoCaso(c, feriados);
  return { ...c, hoje, prazos, situacao: situacaoDoCaso(c, prazos, hoje) };
}
/** Um caso sem aparelho: os dados e a conta são de quem abriu. */
const semAparelho = (oQue: OQueHouve, d: Partial<CasoLido> = {}): CasoComConta =>
  umCaso({ oQue, aparelho: null, como: null, usavaId: null, usavaNome: null, whatsappNele: null, alcance: SEM_ALCANCE, ...d });
const AVISADO: Partial<CasoLido> = {
  decisao: 'avisar', decididoDia: VAZ.avisou, decididoPor: 'eu', decididoPorNome: 'Paulo Reis', quemAjudou: 'Dr. Reis', avisouPessoasDia: VAZ.avisou, avisouAnpdDia: VAZ.avisou,
  receberam: VAZ.clientes - VAZ.perdidos, avisouPor: 'whatsapp',
};
/** Os passos do desenho, com o nome que o servidor dá a cada um. */
const NOME: Record<string, 'sessoes' | 'whatsapp' | 'chip' | 'senhas' | 'boletim'> = { perdi: 'sessoes', wa: 'whatsapp', chip: 'chip', senhas: 'senhas', bo: 'boletim' };
const PASSOS = noDesenho<{ id: string; em: [string, string] }[]>('PASSOS.map(function (p) { return { id: p.id, em: p.em }; })');
const feitosAte = (n: number): PassosFeitos => Object.fromEntries(PASSOS.slice(0, n).map((p) => [NOME[p.id], { em: quando(p.em) }]));
const EU = { eu: 'eu', presidente: true, desliga: true };
const agora = quando([HOJE, '09:20']);
const evento = (d: Partial<EventoDoCasoLido>): EventoDoCasoLido => ({ id: 'x', tipo: 'fotos', porId: 'paulo', porNome: 'Paulo Lima', detalhe: {}, em: agora, ...d });
const envio = (d: Partial<EnvioDoCaso> = {}): EnvioDoCaso => ({ id: 'e', para: 'dms', porOnde: 'email', situacao: 'mandado', texto: '', por: 'Paulo Reis', porId: 'eu', em: agora, ...d });
/** "Em terça" virou "na terça"; "o Paulo" e "o Dr. Reis", só o nome: o Regem não sabe se é "o" ou "a". */
const comoEscrevo = (t: string): string => t.replace(/\b[Ee]m (terça|quarta|quinta|sexta|segunda)/g, (m, d) => `${m[0] === 'E' ? 'Na' : 'na'} ${d}`).replace(/\bo (Paulo|Dr\. Reis)/g, '$1');

describe('o caso de vazamento, contra o desenho', () => {
  it('na hora: a faixa e os passos de quem está na loja', () => {
    const p = pecasDoDesenho('renderVaz', { 'z-mom': 'hora' });
    const c = umCaso({}, VAZ.soube[0]);
    const nilo = { eu: 'nilo', presidente: false, desliga: true };
    expect(faixaDaGerencia(c, 5, true)).toEqual(faixaDoDesenho(p['z-faixa']));
    const l = listaDoDesenho(p['z-passos']);
    const meus = osPassos(c, {}, { ...nilo, eu: 'paulo' });
    // "O do furtado" virou "O do que sumiu": o aparelho pode ter sido perdido.
    expect(meus.map((x) => [x.titulo, x.texto, x.botao ?? x.marca])).toEqual(l.map((x) => [x.titulo, x.texto.replace('O do furtado', 'O do que sumiu'), x.marca]));
    expect(meus.map((x) => x.primeiro)).toEqual([false, true, false, false, false, false]);
    // O "Perdi o celular" é da própria pessoa ou do presidente: outro gerente vê de quem é, e começa pelo que é dele.
    const doNilo = osPassos(c, {}, nilo);
    expect(doNilo[1]).toMatchObject({ id: 'sessoes', texto: 'Quem usava era Paulo. Só essa pessoa ou o presidente tira', marca: 'Com o presidente', botao: null, primeiro: false });
    expect(doNilo.find((x) => x.primeiro)?.id).toBe('whatsapp');
    // Sem a entrega do aviso gravada, a tela não diz que o presidente já sabe.
    expect(faixaDaGerencia(c, 5, false).texto).toBe('Faça nesta ordem. Fale também com o presidente.');
    expect(faixaDaGerencia(c, 0, true)).toEqual({ tom: 'ok', titulo: 'Os passos estão feitos', texto: 'O resto é com o presidente.' });
  });

  it('no dia seguinte: a decisão, os prazos, o que estava nele e as perguntas da lei', () => {
    const p = pecasDoDesenho('renderVaz', { 'z-mom': 'hoje' });
    const c = umCaso();
    expect(faixaDoCaso(c, 'eu')).toEqual(faixaDoDesenho(p['z-faixa']));
    const l = osPassos(c, feitosAte(2), EU);
    expect(l.map((x) => [x.titulo, x.texto.replace('O do que sumiu', 'O do furtado'), x.botao ?? x.marca])).toEqual(listaDoDesenho(p['z-passos']).map((x) => [x.titulo, x.texto, x.marca]));
    expect(l.filter((x) => x.primeiro).map((x) => x.id)).toEqual(['chip']);
    // Na linha da DMS, o botão fica ao lado da marca.
    expect(osPrazos(c, [], agora).map((x) => ({ titulo: x.titulo, texto: x.texto, tom: x.botao ? null : x.tom, marca: x.botao ? 'Avisar' : x.marca }))).toEqual(listaDoDesenho(p['z-prazos']));
    expect(dicaDosPrazos(c)).toBe(semMarcas(/<p class="dica">(.*?)<\/p>/.exec(p['z-prazos'])![1]));
    // "Perguntei" sairia sem ninguém ter perguntado: enquanto ninguém disse, "Falta dizer".
    expect(oQueEstavaNele(c, null, 'eu').map((x) => ({ titulo: x.titulo, texto: x.texto, tom: x.tom, marca: x.marca }))).toEqual(
      listaDoDesenho(p['z-tinha']).map((x) => ({ ...x, texto: comoEscrevo(x.texto), marca: x.marca === 'Perguntei' ? 'Falta dizer' : x.marca })),
    );
    // Duas respostas mudam de propósito: "Nenhum" só vale para o que o Regem guarda; e ele anota o que se MUDA, não o que se olha.
    const perguntas = asPerguntas(c, feitosAte(2), { mudancas: 0 });
    const doDesenho = listaDoDesenho(p['z-precisa']);
    expect(perguntas.filter((x) => x.id !== 'idade' && x.id !== 'cartao' && x.id !== 'abriu').map((x) => ({ titulo: x.titulo, texto: x.texto, tom: x.tom, marca: x.marca }))).toEqual(doDesenho.slice(0, 4));
    expect(perguntas.map((x) => x.titulo).filter((t) => !doDesenho.some((d) => d.titulo === t))).toEqual(['Tem criança, adolescente ou idoso?']);
    expect(perguntas.find((x) => x.id === 'cartao')).toMatchObject({ texto: 'O Regem não guarda', marca: doDesenho[4].marca, tom: 'ok' });
    expect(perguntas.find((x) => x.id === 'abriu')).toMatchObject({
      texto: 'Ficou aberto por 22 minutos. Nesse tempo, esse acesso não mudou nada. O Regem anota o que se muda, não o que se olha', marca: 'Falta saber', tom: 'neu',
    });
    expect(acoesDoCaso(c, [])).toEqual(['advogado', 'rascunhos', 'avisei', 'nao_avisar', 'responder', 'corrigir', 'dms', 'registro']);
  });

  it('depois de avisar: a faixa, os prazos que sobram e o quadro da decisão', () => {
    const p = pecasDoDesenho('renderVaz', { 'z-mom': 'depois' });
    const c = umCaso({ ...AVISADO, fotosNele: false }, VAZ.avisou);
    expect(faixaDoCaso(c, 'eu')).toEqual(faixaDoDesenho(p['z-faixa']));
    expect(osPassos(c, feitosAte(5), EU).map((x) => [x.titulo, x.texto, x.marca])).toEqual(listaDoDesenho(p['z-passos']).map((x) => [x.titulo, x.texto, x.marca]));
    expect(osPrazos(c, [envio()], agora).map((x) => ({ titulo: x.titulo, texto: x.texto, tom: x.tom, marca: x.marca }))).toEqual(listaDoDesenho(p['z-prazos']));
    expect(osPrazos(c, [envio()], agora).map((x) => x.botao)).toEqual([null, null, 'declarei', 'completei']);
    expect(oQueEstavaNele(c, evento({ detalhe: { tem: false } }), 'eu').map((x) => ({ titulo: x.titulo, texto: x.texto, tom: x.tom, marca: x.marca }))).toEqual(
      listaDoDesenho(p['z-tinha']).map((x) => ({ ...x, texto: comoEscrevo(x.texto) })),
    );
    // "O número não existe mais" e "ficou também no cardápio" o Regem não sabe: ele só faz a conta.
    const quadro = quadroDoDesenho(p['z-precisa']).map(({ rotulo, valor }) => ({ rotulo, valor: comoEscrevo(valor).replace('. O número não existe mais', '') }));
    const meu = aDecisao(c, 'eu', null);
    expect(meu.filter((x) => x.rotulo !== 'A ANPD')).toEqual(quadro);
    expect(meu.find((x) => x.rotulo === 'A ANPD')?.valor).toBe('Avisada em quinta, 20/05');
    expect(acoesDoCaso(c, [envio()])).toEqual(['declarei', 'completei', 'registro', 'rascunhos', 'corrigir']);
  });

  it('os textos que saem: ao advogado, às pessoas e à ANPD', () => {
    const c = umCaso();
    const [reis, pessoas, anpd] = noDesenho<string[]>('[TX.reis(), TX.pessoas(), TX.anpd()]').map(comoEscrevo);
    expect(aoAdvogado(c, feitosAte(2), 'Dr. Reis', 2)).toBe(reis.replace('foi para outro às', 'foi para outro aparelho às'));
    const [clientes, daAnpd] = osRascunhos(c, feitosAte(1), { marca: 'Burger da Praça', empresa: null, cnpj: null, pessoa: null });
    expect([clientes.id, clientes.para, daAnpd.id, daAnpd.para]).toEqual(['clientes', 'Para os clientes', 'anpd', 'Para a ANPD']);
    // Sem o artigo antes do nome (a marca pode ser "o"); com a hora em que a loja soube, que a ANPD pede; e com as conversas do WhatsApp.
    expect(clientes.texto).toBe(
      pessoas.replace('Aqui é a Burger', 'Aqui é Burger').replace('foi furtado. Nele', 'foi furtado. A loja soube às 22:05. Nele').replace('o seu endereço.', 'o seu endereço. Se você falou com a loja pelo WhatsApp, a conversa também.'),
    );
    expect(daAnpd.texto).toBe(
      anpd.replace('[nome da empresa e CNPJ]', '[nome da empresa], CNPJ [número]').replace('Em 3 conversas, alergia.', '').replace('endereço. ', 'endereço; 318 conversas do WhatsApp, e 3 falam de alergia.'),
    );
    const cheio = osRascunhos(c, feitosAte(5), { marca: 'Burger da Praça', empresa: 'Burger da Praça Ltda', cnpj: '11222333000181', pessoa: 'Paulo Reis' })[1].texto;
    expect(cheio).toContain('Quem: Burger da Praça Ltda, CNPJ 11.222.333/0001-81. Fala por ela: Paulo Reis.');
    expect(cheio).toContain('O que fizemos: o sistema saiu do aparelho às 22:12, o WhatsApp foi para outro aparelho às 22:20, o chip foi bloqueado na quarta, 19/05, às 09:40,');
    // O que vai ao advogado é o texto conferido e, embaixo, os rascunhos inteiros.
    const vai = comOsRascunhos('  Oi  ', [clientes, daAnpd]);
    expect(vai.startsWith('Oi\n\n\nPARA OS CLIENTES\n\nOi! Aqui é')).toBe(true);
    expect(vai).toContain('PARA A ANPD\n\nQuem:');
  });

  it('o que vai à DMS é o que a tela mostra, sem nome nem número de ninguém', () => {
    const l = oQueVaiADms(umCaso(), { marca: 'Burger da Praça' });
    expect(l).toEqual([
      { rotulo: 'Loja', valor: 'Burger da Praça, Loja Norte' },
      { rotulo: 'O que houve', valor: 'Celular furtado' },
      { rotulo: 'Quando', valor: 'terça, 18/05, às 21:50' },
      { rotulo: 'A loja soube', valor: 'terça, 18/05, às 22:05' },
      { rotulo: 'Quantos clientes', valor: '1.204 clientes' },
    ]);
    expect(oQueVaiADms(umCaso({ foiEm: null, alcance: SEM_ALCANCE, loja: 'Burger da Praça' }), { marca: 'Burger da Praça' }).map((x) => x.valor)).toEqual([
      'Burger da Praça', 'Celular furtado', 'Ainda não se sabe', 'terça, 18/05, às 22:05', 'Ainda não se sabe',
    ]);
  });
});

describe('o caso de vazamento, no que o desenho não mostra', () => {
  it('a faixa muda com o prazo: o dia seguro passou, hoje é o último, e acabou', () => {
    expect(faixaDoCaso(umCaso({}, '2027-05-20'), 'eu').titulo).toBe('Decida hoje se avisa as pessoas');
    expect(faixaDoCaso(umCaso({}, '2027-05-21'), 'eu')).toEqual({ tom: 'crit', titulo: 'Decida hoje se avisa as pessoas', texto: 'Hoje é o último dia.' });
    expect(faixaDoCaso(umCaso({}, '2027-05-22'), 'eu')).toEqual({
      tom: 'crit', titulo: 'O prazo de avisar acabou', texto: 'O último dia foi sexta, 21/05. Se for avisar, avise já e conte por que demorou.',
    });
    // Soube na quinta à noite: o último dia é terça, e o seguro, segunda. No domingo, o dia da semana vai com a data.
    const quinta = { soubeDia: '2027-05-20', soubeEm: quando(['2027-05-20', '23:00']), foiEm: null };
    expect(faixaDoCaso(umCaso(quinta, '2027-05-22'), 'eu').titulo).toBe('Decida até segunda, 24/05, se avisa as pessoas');
  });

  it('avisou só um dos dois: o que falta aparece pelo nome', () => {
    const c = umCaso({ decisao: 'avisar', decididoDia: '2027-05-19', avisouPessoasDia: '2027-05-19' });
    expect(faixaDoCaso(c, 'eu').titulo).toBe('Avise a ANPD até amanhã');
    expect(osPrazos(c, [], agora).slice(1).map((x) => [x.titulo, x.texto, x.marca])).toEqual([
      ['Avisar as pessoas', 'Feito em quarta, 19/05', 'Feito'], ['Avisar a ANPD', 'Até sexta, 21/05', 'Falta'],
    ]);
    expect(faixaDoCaso(umCaso({ decisao: 'avisar', decididoDia: '2027-05-19', avisouAnpdDia: '2027-05-19' }, '2027-05-24'), 'eu').titulo).toBe('O prazo de avisar acabou');
    expect(oQueOCasoPede(c)).toBe('Avisar a ANPD, até amanhã');
  });

  it('decidiu não avisar: o motivo, até quando dá para mudar de ideia, e quem decidiu', () => {
    const d: Partial<CasoLido> = { decisao: 'nao_avisar', decididoDia: '2027-05-19', decididoPor: 'eu', decididoPorNome: 'Paulo Reis', motivo: 'Era um celular novo, sem nada dentro.', quemAjudou: null };
    const c = umCaso(d);
    expect(faixaDoCaso(c, 'eu')).toEqual({ tom: 'info', titulo: 'Você decidiu não avisar', texto: 'Foi em quarta, 19/05. O registro fica guardado até 19/05/2032.' });
    expect(faixaDoCaso(c, 'outra pessoa').titulo).toBe('Paulo decidiu não avisar');
    expect(osPrazos(c, [envio()], agora).slice(1).map((x) => x.titulo)).toEqual(['Avisar as pessoas e a ANPD', 'Se mudar de ideia']);
    expect(aDecisao(c, 'eu', null)[0]).toEqual({ rotulo: 'Você decidiu', valor: 'Não avisar', nota: 'Era um celular novo, sem nada dentro.' });
    expect(acoesDoCaso(c, [envio()])).toEqual(['registro', 'avisei', 'rascunhos', 'corrigir']);
    expect([oQueOCasoPede(c), faixaEmPedidos(c, 'eu')]).toEqual([null, null]);
  });

  it('o passo já feito antes do caso, o boletim com o número e o que só alguns podem', () => {
    const c = umCaso({ equipamentoId: 'pdv', equipamentoNome: 'Balcão', equipamentoTipo: 'pdv', usavaPin: 'a'.repeat(64) });
    const feitos: PassosFeitos = { aparelho: { em: quando(['2027-05-02', '10:00']), ja: true }, boletim: { em: quando(['2027-05-19', '09:00']), numero: '123/2027' } };
    const l = osPassos(c, feitos, EU);
    expect(l.map((x) => x.id)).toEqual(['sessoes', 'aparelho', 'whatsapp', 'chip', 'pins', 'senhas', 'boletim']);
    expect(l[1]).toMatchObject({ feito: true, texto: 'Já estava desligado em domingo, 02/05, às 10:00', desfaz: false });
    expect(l[6]).toMatchObject({ feito: true, texto: 'quarta, 19/05, às 09:00, número 123/2027', desfaz: true });
    expect([quantosFaltam(c, feitos), faltamPassos(5), faltamPassos(1), faltamPassos(0)]).toEqual([5, 'Faltam 5 passos', 'Falta 1 passo', 'Os passos estão feitos']);
    expect([podeOPasso(c, { eu: 'nilo', presidente: false, desliga: false }, 'aparelho'), podeOPasso(c, { eu: 'nilo', presidente: false, desliga: true }, 'aparelho')]).toEqual([false, true]);
    expect(osPassos(c, {}, { eu: 'nilo', presidente: false, desliga: false })[2]).toMatchObject({ id: 'aparelho', texto: 'O seu perfil não abre os aparelhos da loja', botao: null });
  });

  it('perdido, e não furtado: ninguém pergunta se a equipe se machucou', () => {
    expect(osPassos(umCaso({ como: 'perdido' }), {}, EU)[0].id).toBe('sessoes');
    expect(casoNaLoja(umCaso({ como: 'perdido', aparelho: 'computador' }))).toBe('Computador perdido, Loja Norte');
  });

  it('sem saber quem usava nem se o WhatsApp estava nele, a tela pede; e nunca diz que não havia nada', () => {
    const c = umCaso({ usavaId: null, usavaNome: null, whatsappNele: null, alcance: SEM_ALCANCE });
    const l = oQueEstavaNele(c, null, 'eu');
    expect(l.map((x) => [x.id, x.marca, x.botao])).toEqual([
      ['falta', 'Falta dizer', 'corrigir'], ['whatsapp', 'Falta dizer', 'corrigir'], ['cartao', 'Não tinha', null], ['fotos', 'Falta dizer', 'fotos'],
    ]);
    const p = asPerguntas(c, {}, { mudancas: null });
    expect(p.map((x) => x.marca)).toEqual(['Falta saber', 'Falta saber', 'Pesa', 'Falta saber', 'Falta saber', 'Ajuda', 'Falta saber']);
    expect(p[6].texto).toBe('Falta dizer quem usava o aparelho');
  });

  it('a resposta do presidente vence o que o Regem sugere, nos dois sentidos', () => {
    const p = asPerguntas(umCaso({ respostas: { prejudicar: 'nao', cartao: 'sim' } }), feitosAte(1), { mudancas: 3 });
    expect(p[0]).toMatchObject({ marca: 'Ajuda', resposta: 'nao' });
    expect(p.find((x) => x.id === 'cartao')).toMatchObject({ marca: 'Pesa', resposta: 'sim' });
    expect(p.find((x) => x.id === 'abriu')?.texto).toContain('Nesse tempo, 3 coisas mudaram com esse acesso');
    expect(asPerguntas(umCaso(), {}, { mudancas: null }).find((x) => x.id === 'abriu')?.texto).toBe('O Regem ainda não saiu do aparelho');
    expect(asPerguntas(umCaso({ foiEm: null }), feitosAte(1), { mudancas: null }).find((x) => x.id === 'abriu')?.texto).toBe('Falta dizer a que horas ele sumiu. O Regem anota o que se muda, não o que se olha');
  });

  it('mandado à pessoa errada: quem abriu disse que dado era e quantas pessoas, e isso vale no texto a elas', () => {
    const c = semAparelho('pessoa_errada', { alcance: { ...SEM_ALCANCE, grupos: ['equipe'], dito: 12 }, descricao: 'A planilha da escala foi para um grupo errado.', foiEm: null });
    expect([tituloDoQueTinha(c), quemEQuantos(c.alcance)]).toEqual(['O que dava para ver', '12 pessoas']);
    expect(oQueEstavaNele(c, null, 'eu').map((x) => [x.titulo, x.texto])).toEqual([['12 pessoas', 'Quem abriu o caso contou'], ['Quem trabalha na loja', 'Nome, telefone e os dados do cadastro']]);
    expect(asPerguntas(c, {}, { mudancas: null }).map((x) => x.id)).toEqual(PERGUNTAS.filter((x) => x !== 'abriu'));
    const [equipe, anpd] = osRascunhos(c, {}, { marca: 'Burger da Praça', empresa: null, cnpj: null, pessoa: null });
    expect(equipe.para).toBe('Para a equipe');
    expect(equipe.texto).toContain('O seu nome, o seu telefone e os dados do seu cadastro foram parar com a pessoa errada. A loja soube na terça, 18/05, às 22:05.');
    expect(equipe.texto).toContain('[O que a loja já fez]');
    // O que alguém escreveu ao abrir o caso não vai às pessoas nem à ANPD: pode ter o nome de alguém. Ao advogado vai, e o presidente confere antes.
    expect([equipe.texto, anpd.texto].join(' ')).not.toContain('planilha da escala');
    expect(aoAdvogado(c, {}, null, 2)).toContain('Quem abriu o caso escreveu: A planilha da escala foi para um grupo errado.');
    expect(aoAdvogado(c, {}, null, 2)).toContain('1. Precisamos avisar as pessoas e a ANPD?');
    // Só dado da equipe: o contrato com o iFood é sobre cliente, e a linha da DMS não aparece.
    expect(osPrazos(c, [], agora).some((x) => x.id === 'dms')).toBe(false);
  });

  it('o presidente e a equipe estavam no aparelho: um texto para cada público', () => {
    const a: Alcance = { ...ALCANCE, grupos: ['clientes', 'conversas', 'equipe', 'candidatos', 'notas'], equipe: 12, candidatos: 1, notas: 40, idade: 2 };
    const l = osRascunhos(umCaso({ alcance: a }), {}, { marca: 'Burger da Praça', empresa: null, cnpj: null, pessoa: null });
    expect(l.map((x) => x.id)).toEqual(['clientes', 'equipe', 'candidatos', 'anpd']);
    expect(l[0].texto).toContain('Se pediu CPF na nota, o CPF também.');
    expect(l[3].texto).toContain('Que dados: nome, telefone e endereço; 318 conversas do WhatsApp, e 3 falam de alergia; 40 notas com CPF; o cadastro de 12 pessoas da equipe; a ficha de 1 candidato.');
    expect(l[3].texto).toContain('Quantas pessoas: 1.217.');
    expect(quemEQuantos(a)).toBe('1.204 clientes, 12 pessoas da equipe e 1 candidato');
    expect(asPerguntas(umCaso({ alcance: a }), {}, { mudancas: null }).find((x) => x.id === 'idade')).toMatchObject({ texto: '2 pessoas, entre a equipe e os candidatos', marca: 'Pesa' });
  });

  it('passou do prazo: os textos pedem o motivo da demora, e o do advogado não fala mais do dobro', () => {
    const c = umCaso({}, '2027-05-28');
    const [clientes, anpd] = osRascunhos(c, {}, { marca: 'Burger da Praça', empresa: null, cnpj: null, pessoa: null });
    expect([clientes.texto.includes('Demoramos a avisar porque [conte o motivo].'), anpd.texto.includes('Por que demoramos: [conte o motivo].')]).toEqual([true, true]);
    const t = aoAdvogado(c, {}, 'Dra. Lia', 2);
    expect(t.startsWith('Dra. Lia, preciso da sua ajuda hoje.')).toBe(true);
    expect(t).not.toContain('a nossa empresa tem até');
  });

  it('em Pedidos: a faixa diz de que caso se fala, e "Os próximos dias" trazem as duas datas', () => {
    const c = umCaso();
    // As palavras são as da faixa em cima dos pedidos do desenho (`render()` do script).
    expect(faixaEmPedidos(c, 'eu')).toEqual({ tom: 'crit', titulo: 'Decida até amanhã se avisa as pessoas', texto: 'O celular da Loja Norte foi furtado na terça. O último dia é sexta, 21/05.' });
    expect(oQueOCasoPede(c)).toBe('Decidir se avisa, até amanhã');
    const dias = eventosDoCaso(c.id, c, c.prazos, HOJE).map((e) => casoNosProximosDias(e, c));
    expect(dias).toEqual([
      { id: 'c1-avisar', dia: 'quinta, 20/05', texto: 'Celular furtado, Loja Norte', qual: 'Dia seguro', tom: 'warn' },
      { id: 'c1-avisar', dia: 'sexta, 21/05', texto: 'Celular furtado, Loja Norte', qual: 'Último dia', tom: 'crit' },
    ]);
    // Depois de avisar, o último dia é de outra coisa, e a linha diz qual. O id leva o assunto: nenhuma lista junta dois.
    const depois = (hoje: string) => {
      const avisado = umCaso(AVISADO, hoje);
      return eventosDoCaso(avisado.id, avisado, avisado.prazos, hoje).map((e) => casoNosProximosDias(e, avisado)).map((x) => [x.id, x.dia, x.texto, x.qual]);
    };
    expect(depois('2027-05-21')).toEqual([['c1-declarar', 'quarta, 26/05', 'Celular furtado, Loja Norte: dizer à ANPD', 'Último dia']]);
    expect(depois('2027-06-10')).toEqual([['c1-completar', 'quinta, 17/06', 'Celular furtado, Loja Norte: completar na ANPD', 'Último dia']]);
    expect([noDia('2027-05-19', HOJE), noDia('2027-05-15', HOJE), noDia('2027-05-01', HOJE)]).toEqual(['hoje', 'no sábado', 'em 01/05']);
  });

  it('o registro conta cada coisa com quem fez, e a correção com o antes e o agora', () => {
    const c = umCaso();
    const f = (d: Partial<EventoDoCasoLido>): string => fraseDoEventoDoCaso(evento(d), c, HOJE, 'eu');
    expect(f({ tipo: 'abriu', porNome: 'Nilo Prado', porId: 'nilo' })).toBe('Nilo abriu o caso.');
    expect(f({ tipo: 'passo', porId: 'eu', detalhe: { passo: 'boletim', em: quando(['2027-05-19', '09:00']).toISOString(), numero: '77' } })).toBe('Você marcou: o boletim foi feito, na quarta, 19/05, às 09:00. Número 77.');
    expect(f({ tipo: 'sessoes', detalhe: { de: 'Paulo' } })).toBe('Paulo tirou o Regem de todos os aparelhos de Paulo.');
    expect(f({ tipo: 'fotos', detalhe: { tem: true } })).toBe('Paulo disse que tinha foto de cliente no aparelho.');
    expect(f({ tipo: 'respostas', porId: 'eu', detalhe: { respostas: { prejudicar: 'sim', senha: null } } })).toBe('Você respondeu. Pode prejudicar alguém? Sim. Tem senha? Não sei.');
    expect(f({ tipo: 'corrigiu', porId: 'eu', detalhe: { campos: [{ campo: 'quantas', antes: '12', agora: '14' }, { campo: 'foi', antes: null, agora: 'terça, 18/05, às 21:50' }] } })).toBe(
      'Você corrigiu: quantas pessoas, de "12" para "14" e quando aconteceu, de "sem resposta" para "terça, 18/05, às 21:50".',
    );
    expect(f({ tipo: 'decidiu', porId: 'eu', detalhe: { decisao: 'nao_avisar', motivo: 'Era novo.', quemAjudou: 'Dr. Reis' } })).toBe('Você decidiu não avisar. Quem ajudou: Dr. Reis. Por quê: Era novo.');
    expect(f({ tipo: 'avisou', porId: 'eu', detalhe: { pessoas: true, anpd: true, dia: '2027-05-20', numero: 'X1' } })).toBe('Você marcou que avisou as pessoas e a ANPD em quinta, 20/05. Número X1.');
    expect(f({ tipo: 'advogado', porId: 'eu', detalhe: { nome: 'Dr. Reis', situacao: 'nao_sei', porOnde: 'email' } })).toBe('Você tentou mandar o caso a Dr. Reis, e o Regem não sabe se saiu.');
    expect(f({ tipo: 'advogado', porId: 'eu', detalhe: { nome: 'Dr. Reis', situacao: 'nao_saiu', porOnde: 'email' } })).toBe('Você tentou mandar o caso a Dr. Reis, e o e-mail não saiu.');
    expect(f({ tipo: 'advogado', porId: 'eu', detalhe: { nome: 'Dr. Reis', situacao: 'mandado', porOnde: 'email' } })).toBe('Você mandou o caso a Dr. Reis, por e-mail.');
    // Pelo WhatsApp, o Regem só sabe que abriu a conversa: quem mandou, ou não, foi a pessoa.
    expect(f({ tipo: 'advogado', porId: 'eu', detalhe: { situacao: 'aberto', porOnde: 'whatsapp' } })).toBe('Você abriu o WhatsApp com o caso escrito.');
    expect(f({ tipo: 'dms', porId: 'eu', detalhe: { situacao: 'nao_saiu' } })).toBe('Você tentou avisar a DMS, e o aviso não saiu.');
    expect(f({ tipo: 'dms', porId: 'eu', detalhe: { situacao: 'nao_sei' } })).toBe('Você tentou avisar a DMS, e o Regem não sabe se saiu.');
  });

  it('na lista de casos: o que pede o presidente ou, sem nada a pedir, onde o caso está', () => {
    expect(ondeOCasoEsta(umCaso())).toEqual({ pede: 'Decidir se avisa, até amanhã', tom: 'crit' });
    expect(ondeOCasoEsta(umCaso(AVISADO, '2027-05-21'))).toEqual({ pede: 'Dizer à ANPD que as pessoas receberam, até quarta, 26/05', tom: 'warn' });
    expect(ondeOCasoEsta(umCaso({ ...AVISADO, declarouDia: '2027-05-21' }, '2027-05-21'))).toEqual({ pede: 'Completar na ANPD, se precisar, até quinta, 17/06', tom: 'neu' });
    expect(ondeOCasoEsta(umCaso({ ...AVISADO, declarouDia: '2027-05-21', completouDia: '2027-06-01' }, '2027-06-02'))).toEqual({ pede: 'Guardado até 01/06/2032', tom: 'neu' });
  });

  it('o texto que o presidente escreveu fica com as linhas dele, sem o que não se vê', () => {
    const [invisivel, controle] = [String.fromCharCode(0x202e), String.fromCharCode(7)];
    expect(comoEleEscreveu(`  Dr. Reis,\r\n\r\n\r\n\r\npreciso${invisivel} de   ajuda.${controle}\r- um\n- dois  `)).toBe('Dr. Reis,\n\npreciso de ajuda.\n- um\n- dois');
    expect(comoEleEscreveu(` ${invisivel}\n${controle} `)).toBe('');
  });

  it('o tempo que o Regem ficou aberto se lê em minutos, horas ou dias', () => {
    expect([1, 22, 60, 70, 47 * 60, 49 * 60].map(porQuantoTempo)).toEqual(['1 minuto', '22 minutos', '1 hora', '1 hora e 10 minutos', '47 horas', '2 dias']);
  });

  it('nenhum texto diz que precisa avisar, que não precisa, ou que nada aconteceu', () => {
    const casos = [umCaso(), umCaso(AVISADO, VAZ.avisou), umCaso({}, '2027-06-30'), umCaso({ decisao: 'nao_avisar', decididoDia: HOJE, motivo: 'Aparelho novo, sem uso.' }), semAparelho('whatsapp'), semAparelho('outro'), semAparelho('pessoa_errada')];
    const tudo = casos.flatMap((c) => [
      faixaDoCaso(c, 'eu').titulo, faixaDoCaso(c, 'eu').texto, ...osPrazos(c, [], agora).flatMap((x) => [x.titulo, x.texto]), ...asPerguntas(c, {}, { mudancas: 0 }).map((x) => x.texto),
      ...oQueEstavaNele(c, null, 'eu').map((x) => x.texto), ...osRascunhos(c, {}, { marca: 'M', empresa: null, cnpj: null, pessoa: null }).map((r) => r.texto), aoAdvogado(c, {}, null, 2),
    ]);
    // "Precisamos avisar os clientes?" é a pergunta ao advogado; afirmação, nunca.
    expect(tudo.filter((t) => /(você|a loja|tem que|é preciso|precisa) (precisa |tem que )?avisar\b/i.test(t) || /não precisa|não foi nada|não houve nada/i.test(t))).toEqual([]);
  });
});

describe('o registro do caso, o papel que fica 5 anos', () => {
  const FALA = { marca: 'Burger da Praça', empresa: null, cnpj: null, pessoa: null };
  const doPapel = (c: CasoComConta, feitos: PassosFeitos, eventos: EventoDoCasoLido[], anexos: AnexoDoCaso[] = []) => {
    const f = oRegistro({ c, feitos, eventos, envios: [] }, { mudancas: 0 }, anexos);
    const secao = (titulo: string) => f.secoes.find((s) => s.titulo === titulo)?.blocos ?? [];
    return { f, secao, campos: (titulo: string) => Object.fromEntries(secao(titulo).flatMap((b) => b.campos ?? [])), linhas: (titulo: string) => secao(titulo).flatMap((b) => b.linhas ?? []) };
  };

  it('avisou: o que houve, os passos com a hora, as respostas, a decisão e o texto do dia, sempre com o ano', () => {
    const c = umCaso({ ...AVISADO, numero: 52, respostas: { prejudicar: 'sim', cartao: 'nao' }, fotosNele: false, anpdNumero: '0001/2027' }, '2027-05-21');
    const textos = osRascunhos(c, feitosAte(5), FALA).map(({ para, texto }) => ({ para, texto }));
    const eventos = [
      evento({ tipo: 'abriu', porId: 'nilo', porNome: 'Nilo Prado', em: quando(VAZ.soube) }), evento({ tipo: 'fotos', detalhe: { tem: false } }),
      evento({ tipo: 'avisou', porId: 'eu', porNome: 'Paulo Reis', detalhe: { pessoas: true, anpd: true, dia: VAZ.avisou, textos }, em: quando([VAZ.avisou, '10:00']) }),
    ];
    const { f, campos, linhas, secao } = doPapel(c, feitosAte(5), eventos, [{ id: 'a', tipo: 'boletim', mime: 'image/png', em: agora }]);
    expect(f.secoes.map((s) => s.titulo)).toEqual(['O que houve', 'O que a loja fez', 'O que estava nele', 'As perguntas da lei', 'A decisão', 'O texto dos avisos', 'O que aconteceu']);
    expect([f.titulo, f.sub]).toEqual(['Registro do caso', ['Caso nº 52, Loja Norte', 'Tirado em sexta, 21/05/2027.']]);
    expect(campos('O que houve')).toEqual({
      'O caso': 'Celular furtado', Loja: 'Loja Norte', 'Aconteceu em': 'terça, 18/05/2027, às 21:50', 'A loja soube em': 'terça, 18/05/2027, às 22:05', 'Quem abriu o caso': 'Nilo Prado',
      'Quem usava o Regem': 'Paulo Lima',
    });
    expect(linhas('O que a loja fez').at(-1)).toEqual({ forte: 'A foto do boletim', texto: 'Guardado no Regem em quarta, 19/05/2027.' });
    expect(linhas('O que a loja fez')[0].texto).toBe('terça, 18/05/2027, às 22:12.');
    expect(linhas('As perguntas da lei')[0]).toEqual({ forte: 'Pode prejudicar alguém?', texto: 'Sim. O que o Regem sabia: Golpe em nome da loja, com nome e endereço.' });
    expect(linhas('As perguntas da lei').filter((l) => l.texto.startsWith('Sem resposta.'))).toHaveLength(PERGUNTAS.length - 2);
    expect(campos('A decisão')).toMatchObject({
      Decisão: 'Avisar', 'Quem decidiu': 'Paulo Reis', 'Quem ajudou': 'Dr. Reis', 'Último dia da lei': 'sexta, 21/05/2027', 'As pessoas, avisadas em': 'quinta, 20/05/2027', 'Por onde': 'Pelo WhatsApp',
      'Quantas receberam': '1.167', 'Número da ANPD': '0001/2027',
    });
    // O conteúdo de cada aviso, como o Regem o mostrava naquele dia.
    expect(secao('O texto dos avisos').map((b) => b.titulo)).toEqual(['Para os clientes, quinta, 20/05/2027', 'Para a ANPD, quinta, 20/05/2027']);
    expect(linhas('O texto dos avisos').map((l) => l.texto)).toContain('Oi! Aqui é Burger da Praça, Loja Norte.');
    // Quem fez vai pelo nome inteiro: o papel se lê anos depois, e "Você" ou só "Paulo" não seria ninguém.
    expect(linhas('O que aconteceu').map((l) => l.texto)).toEqual([
      'Nilo Prado abriu o caso.', 'Paulo Lima disse que não tinha foto de cliente no aparelho.', 'Paulo Reis marcou que avisou as pessoas e a ANPD em quinta, 20/05/2027.',
    ]);
    expect(JSON.stringify(f)).not.toMatch(/Você|undefined|null|[—–]/);
  });

  it('não avisou: o motivo e quem ajudou ficam no papel, e o que ninguém fez também aparece', () => {
    const c = umCaso({ decisao: 'nao_avisar', decididoDia: '2027-05-20', decididoPor: 'eu', decididoPorNome: 'Paulo Reis', motivo: 'O aparelho voltou no mesmo dia, fechado.', quemAjudou: 'Dr. Reis' }, '2027-05-21');
    const { f, campos, linhas } = doPapel(c, feitosAte(1), [evento({ tipo: 'abriu' })]);
    expect(campos('A decisão')).toEqual({
      Decisão: 'Não avisar', 'Quem decidiu': 'Paulo Reis', 'Decidido em': 'quinta, 20/05/2027', 'Quem ajudou': 'Dr. Reis', 'Por quê': 'O aparelho voltou no mesmo dia, fechado.', 'Último dia da lei': 'sexta, 21/05/2027',
    });
    expect(linhas('O que a loja fez').filter((l) => l.texto === 'Não está marcado.')).toHaveLength(4);
    expect(f.secoes.some((s) => s.titulo === 'O texto dos avisos')).toBe(false);
    const aberto = doPapel(umCaso({ foiEm: null }), {}, []);
    expect([aberto.campos('A decisão').Decisão, aberto.campos('O que houve')['Aconteceu em']]).toEqual(['Ainda sem decisão', 'Ninguém soube dizer']);
  });
});
