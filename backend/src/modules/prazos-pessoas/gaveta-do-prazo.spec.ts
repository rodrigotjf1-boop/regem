import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DE_FABRICA } from './ajustes';
import { avisoDeHoje, diaSeguroNosAjustes, marcasDoAviso } from './avisos-dos-prazos';
import { SAIDA_DO_INTERMITENTE } from './conta-da-saida';
import { CENTRO, COM_VALORES, CONVENCAO, daqui, EQUIPE, HOJE, NORTE, pessoa, RIO, SEM_VALORES } from './equipe-do-prototipo.teste-spec';
import { datasDasFerias } from './ferias';
import { ACOES_DA_GERENCIA, corpoDaGaveta, pedePin, SEM_DETALHES, type ContextoDaGaveta, type CorpoDaGaveta } from './gaveta-do-prazo';
import { linhaDaConvencao, linhasDaPessoa, NADA_FEITO, type LinhaDoPrazo, type LojaDosPrazos, type PessoaDosPrazos } from './linhas-dos-prazos';
import { papelDaRenovacao, papelDasFerias, papelDoFimDaExperiencia } from './papeis';
import { levaNomeDePessoa, NOME_DO_RECADO, textoDoRecado, type Recado } from './recados';
import { FONTES, REGRAS } from './regras-dos-prazos';

// A GAVETA de cada prazo contra as palavras do protótipo, o que avisar em cada dia, os recados e os papéis. No fim, duas varreduras: nenhum
// texto desta área fala do que é proibido, e nenhum valor chega a quem não pode ver.

const CONV = { nome: 'A convenção do Rio', fim: RIO.fim, pisoEspecial: RIO.especial, multa: RIO.multa, homologaDepoisDe: 1 };
const contexto = (p: PessoaDosPrazos | null, mais: Partial<ContextoDaGaveta> = {}): ContextoDaGaveta => ({
  hoje: HOJE, pessoa: p, loja: CENTRO, convencao: CONV, detalhes: { ...SEM_DETALHES, faltas: 0, atrasos: 0, tarefasFeitas: 96, turnosNaLicenca: 7 },
  comValores: true, ehPresidente: true, comRecado: true, ...mais,
});
const GERENTE: Partial<ContextoDaGaveta> = { comValores: false, ehPresidente: false };
const abrir = (p: PessoaDosPrazos, tipo: LinhaDoPrazo['tipo'], mais: Partial<ContextoDaGaveta> = {}): CorpoDaGaveta => {
  const c = contexto(p, mais);
  const loja: LojaDosPrazos = { ...c.loja, hoje: c.hoje };
  const l = linhasDaPessoa(p, loja, c.comValores ? COM_VALORES : SEM_VALORES).find((x) => x.tipo === tipo);
  if (!l) throw new Error(`${p.nome} não tem a linha ${tipo}`);
  return corpoDaGaveta(l, { ...c, loja });
};
const parte = (g: CorpoDaGaveta, titulo: string) => g.partes.find((x) => x.titulo === titulo)!;
const chaves = (g: CorpoDaGaveta) => g.acoes.map((a) => a.chave);

describe('a gaveta, com as palavras do protótipo', () => {
  it('férias que passaram do dia seguro: quando começam e quanto sai em dobro', () => {
    const g = abrir(pessoa('davi'), 'ferias', { loja: NORTE });
    expect(g.topo).toEqual({
      tom: 'crit', titulo: 'O papel já devia ter sido entregue',
      texto: 'Avisando hoje, as férias começam em quarta, 27/01/2027, e 16 dias saem em dobro: cerca de R$ 1.294,22 a mais.',
    });
    expect(abrir(pessoa('davi'), 'ferias', { loja: NORTE, ...GERENTE }).topo.texto).toBe('Avisando hoje, as férias começam em quarta, 27/01/2027, e 16 dias saem em dobro.');
  });

  it('férias no prazo: as datas, a conta com o porquê e o que conferir', () => {
    const g = abrir(pessoa('bruno'), 'ferias');
    expect(g.topo).toMatchObject({ tom: 'warn', titulo: 'O papel do aviso sai até quarta, 30/12', texto: 'As férias têm de começar até sexta, 29/01/2027.' });
    expect(parte(g, 'As datas').datas).toEqual([
      { nome: 'Entregar o papel do aviso', dia: '2026-12-30', nota: '30 dias antes de começar', quando: 'em 2 dias', tom: 'warn' },
      { nome: 'Último dia para começar', dia: '2027-01-29', nota: 'Para caber os 30 dias', quando: 'em 32 dias', tom: null },
      { nome: 'Limite', dia: '2027-03-03', nota: 'Depois daqui, os dias são em dobro', quando: 'em 2 meses', tom: null },
    ]);
    expect(parte(g, 'A conta').textos.map((t) => t.texto)).toEqual([
      'Bruno completou 12 meses de trabalho em 03/03/2026. A loja tem mais 12 para dar as férias: até 03/03/2027.',
      'As folgas são segunda e terça. Férias não começam na folga, no feriado nem nos 2 dias antes. Por isso o último dia é sexta, 29/01/2027, e não terça, 02/02/2027.',
      'As últimas férias informadas, de 04/06/2025, fecharam o período anterior.',
    ]);
    expect(parte(g, 'Para conferir').textos).toEqual([
      { nome: 'Faltas sem justificativa', texto: 'Mais de 5 no período diminuem os 30 dias. Bruno não teve nenhuma.' },
      { nome: 'Quem cobre', texto: 'Ninguém mais da função tem férias marcadas nesses dias.' },
    ]);
    expect(g.acoes[0]).toEqual({ chave: 'escolher_data', rotulo: 'Escolher a data', principal: true, pin: false, rota: null });
  });

  it('mais de 5 faltas: mostra e diz quem confirma; não consegui ler não é "nenhuma"', () => {
    const com = (faltas: number | null) =>
      parte(abrir(pessoa('bruno'), 'ferias', { detalhes: { ...SEM_DETALHES, faltas } }), 'Para conferir').textos[0].texto;
    expect(com(6)).toBe('Mais de 5 no período diminuem os 30 dias. Bruno teve 6. A contabilidade confirma quantos dias ficam.');
    expect(com(5)).toBe('Mais de 5 no período diminuem os 30 dias. Bruno teve 5.');
    expect(com(null)).toBe('Mais de 5 no período diminuem os 30 dias. Não consegui ler as deste período.');
  });

  it('experiência: as duas partes, o que o ponto mostra e as respostas', () => {
    const g = abrir(pessoa('ana'), 'exper');
    expect(g.topo).toEqual({ tom: 'warn', titulo: '45 dias em quinta, 31/12', texto: 'Sem resposta, vira contrato normal no dia seguinte.' });
    expect(parte(g, 'As datas').datas.map((d) => [d.nome, d.dia, d.quando])).toEqual([
      ['Entrou', '2026-11-17', 'há 41 dias'], ['Decidir até', '2026-12-28', 'hoje'], ['Fim da primeira parte', '2026-12-31', 'em 3 dias'], ['Se renovar, vai até', '2027-02-14', 'em 48 dias'],
    ]);
    expect(parte(g, 'O que o ponto mostra')).toMatchObject({
      pares: [
        { nome: 'Faltas sem justificativa', valor: 'Nenhuma', nota: null }, { nome: 'Atrasos', valor: 'Nenhum', nota: null },
        { nome: 'Tarefas', valor: '96% feitas', nota: null },
      ],
      textos: [{ nome: null, texto: 'São números. Quem conhece Ana é você.' }],
    });
    expect(chaves(g)).toEqual(['renovar', 'encerrar', 'adiar']);
    expect(chaves(abrir(pessoa('gustavo'), 'exper', { loja: NORTE }))).toEqual(['fica', 'encerrar', 'imprimir', 'recado_renovacao', 'adiar']);
    // O contrato que já traz as duas datas não pede papel de renovação.
    const sozinha = { ...pessoa('ana'), experiencia: { ...pessoa('ana').experiencia!, renovaSozinha: true } };
    expect(abrir(sozinha, 'exper').topo.texto).toBe('Sem resposta, segue até o 90º dia: o contrato já diz as duas datas.');
    expect(chaves(abrir(sozinha, 'exper'))).toEqual(['segue', 'encerrar', 'adiar']);
    // Ao gerente, só o adiar: quem decide sobre o contrato é o presidente.
    expect(chaves(abrir(pessoa('ana'), 'exper', GERENTE))).toEqual(['adiar']);
  });

  it('rescisão: por que o dia seguro é antes, o que falta e a homologação', () => {
    const g = abrir(pessoa('igor'), 'rescisao');
    expect(g.topo).toEqual({ tom: 'warn', titulo: 'Pagar até quarta, 30/12', texto: 'O prazo cai no feriado de Ano-Novo, e na véspera os bancos não atendem.' });
    expect(parte(g, 'O que falta').passos.map((x) => [x.chave, x.nota, x.feitoEm])).toEqual([
      ['conta', 'A contabilidade ainda não mandou', null], ['pagamento', 'E guardar o comprovante aqui', null],
      ['exame', 'Marque na clínica. Aqui fica só a data', null], ['papeis', 'Com a assinatura de quem recebe', null],
    ]);
    expect(parte(g, 'Para conferir').textos).toEqual([
      { nome: 'Homologação', texto: 'Igor tem mais de 1 ano de casa. A convenção do Rio manda homologar no sindicato.' },
      { nome: 'Se atrasar', texto: 'A loja paga um salário a mais, para a pessoa: R$ 2.150,00.' },
    ]);
    expect(chaves(g)).toEqual(['recado_rescisao', 'paguei', 'conta_chegou', 'exame_feito', 'papeis_entregues', 'adiar']);
    const gerente = abrir(pessoa('igor'), 'rescisao', GERENTE);
    expect(parte(gerente, 'Para conferir').textos[1].texto).toBe('A loja paga um salário a mais, para a pessoa.');
    expect(chaves(gerente)).toEqual(['exame_feito', 'papeis_entregues', 'adiar']);
  });

  it('rescisão: o título acompanha o dia, e o pago sem comprovante continua aberto', () => {
    const em = (hoje: string, rescisao = NADA_FEITO) => abrir({ ...pessoa('igor'), rescisao }, 'rescisao', { hoje });
    expect(em('2026-12-31').topo).toEqual({ tom: 'crit', titulo: 'Pagar hoje: o prazo da lei é sexta, 01/01/2027', texto: 'O último dia seguro era quarta, 30/12.' });
    expect(em('2027-01-03').topo).toMatchObject({ tom: 'crit', titulo: 'O prazo era sexta, 01/01' });
    const pago = { ...NADA_FEITO, pagoEm: '2026-12-29' };
    expect(parte(em('2026-12-30', pago), 'O que falta').passos[1]).toEqual({ chave: 'pagamento', nome: 'Pagar no banco', nota: 'Pago em 29/12/2026. Falta o comprovante', feitoEm: null });
    expect(em('2026-12-30', { ...pago, comComprovante: true }).topo.titulo).toBe('Pago. Falta o exame de saída e entregar os papéis');
  });

  it('afastamento: os dias, a pergunta que ele não faz e a volta depois de 30 dias', () => {
    const g = abrir(pessoa('fabio'), 'afasta', { loja: NORTE });
    expect(g.topo).toEqual({
      tom: 'warn', titulo: '13 dias em 60', texto: 'Se voltar a se afastar pelo mesmo motivo até sexta, 08/01/2027, do 16º dia em diante é com a Previdência.',
    });
    expect(parte(g, 'Os dias').periodos).toEqual([{ dias: 9, de: '2026-11-09', ate: '2026-11-17' }, { dias: 4, de: '2026-12-15', ate: '2026-12-18' }]);
    expect(parte(g, 'Para conferir').textos[0].texto).toBe(
      'O Regem não sabe, e não guarda. Só o mesmo motivo se soma. A contabilidade confirma com o atestado que ela recebeu.',
    );
    expect(parte(g, 'Para conferir').textos[1].texto).toBe('Aí precisa do exame de retorno. Não é o caso.');
    const longo = { ...pessoa('fabio'), afastamentos: [{ primeiroDia: '2026-12-01', dias: 30 }] };
    expect(parte(abrir(longo, 'afasta'), 'Para conferir').textos[1].texto).toBe('Aí precisa do exame de retorno. É o caso.');
  });

  it('licença do pai: a data prevista, a certa e a que passou', () => {
    const g = abrir(pessoa('otavio'), 'pai');
    expect(g.topo).toEqual({ tom: 'info', titulo: '10 dias, a partir de quarta, 20/01/2027', texto: 'É a data prevista. No dia certo, o Regem refaz a conta.' });
    expect(parte(g, 'As datas').datas.map((d) => [d.nome, d.dia, d.nota])).toEqual([
      ['Avisou a loja', '2026-12-18', 'O pedido é 30 dias antes'], ['Cobrir os turnos até', '2027-01-05', 'Duas semanas antes'],
      ['Licença', '2027-01-20', 'Até 29/01/2027. São 10 dias para quem nasce em 2027'], ['Tem proteção até', '2027-02-28', '1 mês depois da licença'],
    ]);
    expect(parte(g, 'Para conferir').textos[1].texto).toBe('7 turnos ficam sem gente. Dá para oferecer aos intermitentes.');
    expect(chaves(g)).toEqual(['cobrir', 'nasceu', 'turnos_cobertos', 'adiar']);
    expect(chaves(abrir(pessoa('otavio'), 'pai', { hoje: '2027-01-21' }))).toEqual(['nasceu', 'adiar']);
  });

  it('salário abaixo do piso: a diferença por mês e desde quando', () => {
    const g = abrir(pessoa('elisa'), 'piso');
    expect(g.topo).toEqual({
      tom: 'crit', titulo: 'R$ 57,62 por mês abaixo do piso', texto: 'Desde 01/03/2026, são 10 meses: R$ 576,20, sem as diferenças de férias, 13º e FGTS.',
    });
    expect(parte(g, 'A conta').pares.map((x) => [x.nome, x.valor])).toEqual([
      ['Piso de garçonete', 'R$ 1.907,62'], ['Salário hoje', 'R$ 1.850,00'], ['Diferença por mês', 'R$ 57,62'], ['Corrigir até', 'quinta, 07/01/2027'],
    ]);
    expect(parte(g, 'Para conferir').textos.map((t) => t.nome)).toEqual(['A loja pode usar o piso especial?', 'Se não corrigir']);
    expect(parte(abrir(pessoa('elisa'), 'piso', { convencao: null }), 'Para conferir').textos).toEqual([
      { nome: 'O salário está certo?', texto: 'A contabilidade confirma qual piso vale para a função.' },
    ]);
  });

  it('o reajuste é da convenção; o dado que falta diz onde achar', () => {
    const base = linhaDaConvencao(CONVENCAO, HOJE, COM_VALORES)!;
    const g = corpoDaGaveta(base, contexto(null));
    expect(g.topo).toMatchObject({ tom: 'ok', titulo: 'Reajuste em segunda, 01/03/2027' });
    expect(parte(g, 'As datas').datas.map((d) => [d.nome, d.dia])).toEqual([
      ['Procurar os valores novos', '2027-01-30'], ['Data-base', '2027-03-01'], ['Fim da convenção', '2028-02-29'],
    ]);
    expect(parte(g, 'Para conferir').textos[0].texto).toBe('O contrato que termina de 30/01/2027 a 28/02/2027 custa um salário a mais. O aviso prévio conta.');
    const f = abrir(pessoa('helena'), 'falta', GERENTE);
    expect(f.topo).toEqual({ tom: 'ouro', titulo: 'Falta o dia da admissão', texto: 'Sem isso, ninguém avisa das férias de Helena.' });
    expect(f.partes.map((x) => x.titulo)).toEqual(['Onde achar', 'O salário']);
  });

  it('férias com data: o que passa do limite sai do período delas, e não do que está em aberto agora', () => {
    const marcada = { id: 'de1', comeca: '2027-02-04', termina: '2027-03-05', combinada: { id: 'c1', periodo: 1 } };
    const g = abrir({ ...pessoa('bruno'), naEscala: [marcada] }, 'pagar');
    expect(g.topo).toEqual({
      tom: 'ok', titulo: 'Pagar até terça, 02/02/2027',
      texto: 'De 04/02/2027 a 05/03/2027, 30 dias. Cerca de R$ 3.057,78. O valor certo é o da contabilidade.',
    });
    const papel = abrir({ ...pessoa('bruno'), naEscala: [marcada] }, 'papel', GERENTE);
    expect(papel.topo.titulo).toBe('Entregar o papel até terça, 05/01/2027');
    expect(chaves(papel)).toEqual(['papel_entregue', 'imprimir', 'desfazer_ferias', 'adiar']);
    const direto = abrir({ ...pessoa('bruno'), naEscala: [{ ...marcada, combinada: null }] }, 'papel');
    expect(chaves(direto)).not.toContain('desfazer_ferias');
    expect(parte(direto, 'Para conferir').textos[0].texto).toBe('Estas férias foram marcadas direto na Escala. Para mudar ou tirar, é por lá.');
  });

  it('o ajuste desligado tira os recados; o que leva dado de pessoa pede o PIN', () => {
    expect(chaves(abrir(pessoa('igor'), 'rescisao', { comRecado: false }))).not.toContain('recado_rescisao');
    for (const g of [abrir(pessoa('igor'), 'rescisao'), abrir(pessoa('elisa'), 'piso'), abrir(pessoa('fabio'), 'afasta'), abrir(pessoa('ana'), 'exper')])
      for (const a of g.acoes) expect([a.chave, a.pin]).toEqual([a.chave, pedePin(a.chave)]);
    expect(['renovar', 'encerrar', 'recado_piso', 'recado_custo'].map((a) => pedePin(a as never))).toEqual([true, true, true, false]);
    expect([...ACOES_DA_GERENCIA].filter(pedePin)).toEqual([]);
  });

  it('o corpo é fechado: toda parte tem as mesmas listas', () => {
    for (const { p, loja } of EQUIPE)
      for (const l of linhasDaPessoa(p, loja, COM_VALORES)) {
        const g = corpoDaGaveta(l, contexto(p, { loja }));
        for (const x of g.partes) expect(Object.keys(x)).toEqual(['titulo', 'datas', 'pares', 'passos', 'periodos', 'textos']);
        for (const f of g.fontes) expect(f).toEqual({ nome: expect.any(String), url: expect.stringMatching(/^https:/), lidaEm: expect.stringMatching(/^2026-12-/) });
      }
  });
});

describe('o que avisar', () => {
  const linha = (id: string, tipo: LinhaDoPrazo['tipo']) => linhasDaPessoa(pessoa(id), CENTRO, COM_VALORES).find((l) => l.tipo === tipo)!;
  const marcas = (l: LinhaDoPrazo, a = DE_FABRICA) => marcasDoAviso(l, a).map((m) => [m.marca, m.dia, m.diaSeguro]);

  it('cada tipo nos dias da tabela, com o último dia seguro da rescisão e do papel das férias', () => {
    expect(marcas(linha('ana', 'exper'))).toEqual([['10', '2026-12-21', false], ['3', '2026-12-28', false]]);
    expect(marcas(linha('elisa', 'ferias'))).toEqual([
      ['90', '2026-12-11', false], ['60', '2027-01-10', false], ['45', '2027-01-25', false], ['2', '2027-03-09', false], ['0', '2027-03-11', true],
    ]);
    expect(marcas(linha('igor', 'rescisao'))).toEqual([['5', '2026-12-25', false], ['2', '2026-12-28', false], ['0', '2026-12-30', true]]);
    expect(marcas(linhaDaConvencao(CONVENCAO, HOJE, COM_VALORES)!)).toEqual([['60', '2026-12-31', false], ['30', '2027-01-30', false], ['7', '2027-02-22', false]]);
    expect(marcas(linhaDaConvencao(CONVENCAO, HOJE, COM_VALORES)!, { ...DE_FABRICA, lembrarDoReajuste: false })).toEqual([]);
    expect(marcas(linha('elisa', 'ferias'), { ...DE_FABRICA, primeiroAvisoDeFerias: 120 })[0]).toEqual(['120', '2026-11-11', false]);
    expect(marcas(linha('ana', 'exper'), { ...DE_FABRICA, avisoDaExperiencia: 3 })).toEqual([['3', '2026-12-28', false]]);
  });

  it('hoje sai um por prazo, o da última marca alcançada, com a chave que não repete', () => {
    const avisos = EQUIPE.flatMap((x) => linhasDaPessoa(x.p, x.loja, COM_VALORES)).flatMap((l) => avisoDeHoje(l, DE_FABRICA, HOJE) ?? []);
    expect(avisos.map((a) => [a.linhaId, a.marca, a.diaSeguro])).toEqual([
      ['exper_ana', '3', false], ['ferias_bruno', '2', false], ['ferias_davi', '0', true], ['piso_elisa', 'apareceu', false], ['ferias_elisa', '90', false],
      ['afasta_fabio', 'apareceu', false], ['rescisao_igor', '2', false], ['pai_otavio', 'apareceu', false],
    ]);
    expect(avisoDeHoje(linha('bruno', 'ferias'), DE_FABRICA, HOJE)).toEqual({
      chave: 'ferias:bruno:2025-03-04', linhaId: 'ferias_bruno', tipo: 'ferias', colaboradorId: 'bruno', unidadeId: 'centro', marca: '2', marcaEm: '2026-12-28',
      ate: '2026-12-30', diaSeguro: false, obrigatorio: false,
    });
    // O que apareceu não tem dia: assim, o último dia seguro dele ainda vira lembrete.
    expect(avisos.find((a) => a.linhaId === 'pai_otavio')).toMatchObject({ marca: 'apareceu', marcaEm: '' });
  });

  it('responder até quando: o último dia seguro e, depois dele, o da lei; a data que não é um prazo não entra', () => {
    const ate = (quem: string, tipo: LinhaDoPrazo['tipo'], hoje = HOJE) => avisoDeHoje(linha(quem, tipo), DE_FABRICA, hoje)!.ate;
    expect(['2026-12-28', '2026-12-31', '2027-01-02'].map((dia) => ate('igor', 'rescisao', dia))).toEqual(['2026-12-30', '2027-01-01', null]);
    // Nas férias, a data da linha é o limite do período; no afastamento, até quando a soma vale.
    expect([ate('bruno', 'ferias'), ate('davi', 'ferias'), ate('fabio', 'afasta')]).toEqual(['2026-12-30', null, null]);
  });

  it('adiado fica quieto até o dia pedido, e nele o aviso volta', () => {
    const adiada = { ...linha('igor', 'rescisao'), adiadoAte: daqui(5) };
    expect(avisoDeHoje(adiada, DE_FABRICA, HOJE)).toBeNull();
    // Enquanto o dono não diz o sim à DP-15, o último dia seguro se adia como os outros.
    expect(avisoDeHoje(adiada, DE_FABRICA, '2026-12-30')).toBeNull();
    expect(avisoDeHoje(linha('igor', 'rescisao'), DE_FABRICA, '2026-12-31')).toMatchObject({ marca: '0', diaSeguro: true, obrigatorio: false });
    // No dia pedido há o que dizer de novo, mesmo entre uma marca e outra da tabela.
    const elisa = { ...linha('elisa', 'ferias'), lembrarEm: daqui(3) };
    expect(avisoDeHoje(elisa, DE_FABRICA, daqui(3))).toMatchObject({ marca: `lembrar:${daqui(3)}`, marcaEm: daqui(3) });
    expect(avisoDeHoje(elisa, DE_FABRICA, '2027-01-10')).toMatchObject({ marca: '60' });
    // Pedir para lembrar não faz avisar o que os ajustes calaram.
    expect(marcas({ ...linhaDaConvencao(CONVENCAO, HOJE, COM_VALORES)!, lembrarEm: HOJE }, { ...DE_FABRICA, lembrarDoReajuste: false })).toEqual([]);
  });

  it('nos Ajustes, o último dia seguro aparece como está no Mister; com o sim do dono, ele perde o caminho e ganha o cadeado', () => {
    const onde = { texto: 'Mister › Avisos e relatórios', rota: '/mister?parte=avisos' };
    expect([diaSeguroNosAjustes(true), diaSeguroNosAjustes(false)]).toEqual([{ texto: 'Ligado', onde }, { texto: 'Desligado', onde }]);
    expect(diaSeguroNosAjustes(false, true)).toEqual({ texto: 'Sempre avisa', onde: null });
  });
});

describe('os recados e os papéis', () => {
  const RITA = 'Rita Moraes, Contábil Horizonte';
  const recados: Recado[] = [
    { assunto: 'rescisao', pessoa: 'Igor Martins', saiuEm: '2026-12-22', prazo: '2027-01-01', porque: 'É feriado, e na véspera os bancos não atendem.', seguro: '2026-12-30', contaChegou: false },
    { assunto: 'previdencia', pessoa: 'Fábio Lima', dias: 13, quais: pessoa('fabio').afastamentos },
    { assunto: 'piso', pessoa: 'Elisa Prado', funcao: 'Garçonete', salario: 185000, piso: RIO.piso, pisoEspecial: RIO.especial, pagamento: '2027-01-07', desde: '2026-03-01' },
    { assunto: 'dados', pessoa: 'Helena Castro', falta: 'o dia da admissão e o salário' },
    { assunto: 'custo', pessoa: 'Bruno Nunes', dia: '2026-12-28' },
    { assunto: 'convencao', atual: 'Bares e restaurantes do Rio, 2026/2028' },
    { assunto: 'ferias', pessoa: 'Bruno Nunes', comeca: '2027-01-27', termina: '2027-02-25', dias: 30, periodo: { inicio: '2025-03-04', fim: '2026-03-03' }, pagarAte: '2027-01-25' },
    { assunto: 'renovacao', pessoa: 'Ana Souza', entrou: '2026-11-17', vaiAte: '2027-02-14' },
    { assunto: 'encerramento', pessoa: 'Ana Souza', fim: '2026-12-31', pagarAte: '2027-01-08' },
  ];
  it('as mensagens, com as datas e os números', () => {
    const t = Object.fromEntries(recados.map((r) => [r.assunto, textoDoRecado(r, RITA, HOJE)]));
    expect(t).toEqual({
      rescisao: 'Olá, Rita. Falta a conta da rescisão de Igor Martins, que saiu em 22/12/2026, e a guia do FGTS. O prazo é 01/01/2027. É feriado, e na véspera os bancos não atendem. Preciso pagar até quarta, 30/12. Consegue mandar hoje?',
      previdencia: 'Olá, Rita. Fábio Lima teve 13 dias de afastamento em 60: 9 dias a partir de 09/11/2026 e 4 dias a partir de 15/12/2026. Pode conferir, pelos atestados que estão com vocês, se é caso de Previdência?',
      piso: 'Olá, Rita. O salário de Elisa Prado está em R$ 1.850,00, e o piso de garçonete na convenção é R$ 1.907,62. A loja pode usar o piso especial, de R$ 1.733,45? Se não, corrija no pagamento de 07/01/2027 e me diga quanto devemos desde março.',
      dados: 'Olá, Rita. Pode me mandar o dia da admissão e o salário de Helena Castro?',
      custo: 'Olá, Rita. Quanto ficaria a rescisão de Bruno Nunes, sem justa causa, em 28/12/2026? Ainda não decidi: é só para eu saber o valor.',
      convencao: 'Olá, Rita. Qual convenção coletiva vale para cada loja nossa? A que eu tenho é a Bares e restaurantes do Rio, 2026/2028. E a loja pode usar o piso especial, se ela tiver um?',
      ferias: 'Olá, Rita. Combinamos as férias de Bruno Nunes: de 27/01/2027 a 25/02/2027, 30 dias, do período de 04/03/2025 a 03/03/2026. Pode preparar o recibo? Preciso pagar até segunda, 25/01/2027.',
      renovacao: 'Olá, Rita. Renovamos a experiência de Ana Souza, que começou em 17/11/2026. Ela vai até 14/02/2027. Pode informar o governo com estas datas?',
      encerramento: 'Olá, Rita. A experiência de Ana Souza termina em 31/12/2026, no dia certo, e não vamos renovar. Pode preparar a rescisão? Preciso pagar até sexta, 08/01/2027.',
    });
    expect(textoDoRecado(recados[3], null, HOJE)).toBe('Olá. Pode me mandar o dia da admissão e o salário de Helena Castro?');
    expect(recados.filter((r) => !levaNomeDePessoa(r.assunto)).map((r) => r.assunto)).toEqual(['convencao']);
  });
  it('um nome de cadastro não vira link nem formatação na mensagem', () => {
    expect(textoDoRecado({ assunto: 'dados', pessoa: '*Ana* https://golpe.example/x', falta: 'o salário' }, 'www.golpe.example', HOJE)).not.toMatch(/https?:|www\.|\*/);
  });

  const quem = { empresa: 'Burger da Praça', loja: 'Loja Centro', pessoa: 'Bruno Nunes', funcao: 'Cozinheiro' };
  it('o aviso de férias, em duas vias, sem valor nenhum', () => {
    const p = papelDasFerias(quem, datasDasFerias('2027-01-27', 30, ['2027-01-20']), 30, { inicio: '2025-03-04', fim: '2026-03-03' });
    expect(p).toMatchObject({ titulo: 'Aviso de férias', vias: 2, assinaturas: ['Burger da Praça', 'Bruno Nunes'] });
    expect(p.linhas.map((l) => `${l.nome}: ${l.valor}`)).toEqual([
      'Empresa: Burger da Praça', 'Loja: Loja Centro', 'Nome: Bruno Nunes', 'Função: Cozinheiro', 'Primeiro dia: Quarta, 27/01/2027', 'Último dia: Quinta, 25/02/2027',
      'Quantos dias: 30 dias', 'Do período: 04/03/2025 a 03/03/2026', 'Volta ao trabalho: Sexta, 26/02/2027', 'Pagamento até: Segunda, 25/01/2027',
    ]);
    expect(JSON.stringify(p)).not.toMatch(/R\$/);
  });
  it('a renovação e o fim da experiência', () => {
    expect(papelDaRenovacao(quem, { entrou: '2026-11-17', fim: '2026-12-31', vaiAte: '2027-02-14' }).texto).toEqual([
      'As partes renovam a experiência uma única vez, até 14/02/2027. O resto do contrato não muda.',
    ]);
    expect(papelDoFimDaExperiencia(quem, { entrou: '2026-11-17', fim: '2026-12-31', pagarAte: '2027-01-08' }).texto[0]).toBe(
      'O contrato de experiência termina em 31/12/2026, no dia combinado, e não será renovado.',
    );
  });
});

describe('o que não pode falhar', () => {
  /** Tudo o que a pessoa lê: as gavetas de todos, em todos os papéis, e as frases fixas. */
  const frases = (): string[] => {
    const r: string[] = [SAIDA_DO_INTERMITENTE, ...Object.values(NOME_DO_RECADO), ...REGRAS.flatMap((x) => [x.nome, x.regra, x.avisa]), ...Object.values(FONTES).map((f) => f.nome)];
    for (const hoje of [HOJE, '2026-12-31', '2027-01-21', '2027-03-15'])
      for (const { p, loja } of EQUIPE)
        for (const quem of [{}, GERENTE])
          for (const l of linhasDaPessoa(p, { ...loja, hoje }, 'comValores' in quem ? SEM_VALORES : COM_VALORES)) {
            const g = corpoDaGaveta(l, contexto(p, { loja: { ...loja, hoje }, hoje, ...quem }));
            r.push(l.titulo, l.sub, g.topo.titulo, g.topo.texto, ...g.acoes.map((a) => a.rotulo));
            for (const x of g.partes)
              r.push(
                x.titulo, ...x.datas.flatMap((d) => [d.nome, d.nota]), ...x.pares.flatMap((d) => [d.nome, d.valor, d.nota ?? '']),
                ...x.passos.flatMap((d) => [d.nome, d.nota]), ...x.textos.flatMap((d) => [d.nome ?? '', d.texto]),
              );
          }
    return [...new Set(r)];
  };

  it('nenhum texto tem travessão, nem "undefined", nem data crua', () => {
    const t = frases();
    expect(t.length).toBeGreaterThan(100);
    expect(t.filter((x) => /[—–]|undefined|null|NaN|\d{4}-\d{2}-\d{2}/.test(x))).toEqual([]);
  });

  it('nada pergunta de gravidez, doença ou deficiência, nem diz quem deve sair', () => {
    const proibido = /gr[aá]vid|gestante|doen[cç]a|defici[eê]ncia|\bcid\b|diagn[oó]stic|deveria sair|melhor demitir|recomendo|candidat[oa]s? a sair|pior desempenho|ranking/i;
    expect(frases().filter((x) => proibido.test(x))).toEqual([]);
    // E nem no código da área, fora das próprias specs e dos comentários que dizem que não se guarda.
    const pasta = __dirname;
    for (const nome of readdirSync(pasta).filter((f) => f.endsWith('.ts') && !/spec\.ts$/.test(f))) {
      const codigo = readFileSync(join(pasta, nome), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect([nome, proibido.exec(codigo)?.[0] ?? null]).toEqual([nome, null]);
    }
  });

  it('nenhuma gaveta do gerente traz valor, salário em número ou o piso', () => {
    for (const { p, loja } of EQUIPE)
      for (const l of linhasDaPessoa(p, loja, SEM_VALORES)) {
        const texto = JSON.stringify(corpoDaGaveta(l, contexto(p, { loja, ...GERENTE })));
        expect(texto).not.toMatch(/R\$/);
        if (p.salario !== null) expect(texto).not.toContain(String(p.salario));
      }
  });
});
