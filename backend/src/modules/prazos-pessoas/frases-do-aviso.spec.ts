import { DE_FABRICA } from './ajustes';
import { avisoDeHoje } from './avisos-dos-prazos';
import { somarDias } from './contas-dos-prazos';
import { CENTRO, COM_VALORES, CONVENCAO, EQUIPE, HOJE, NORTE, pessoa } from './equipe-do-prototipo.teste-spec';
import { escreverOAviso, type AvisoEscrito, type ContextoDoAviso } from './frases-do-aviso';
import { SEM_DETALHES } from './gaveta-do-prazo';
import { linhaDaConvencao, linhasDaPessoa, type LinhaDoPrazo, type LojaDosPrazos, type PessoaDosPrazos } from './linhas-dos-prazos';

// O QUE CADA AVISO DIZ, com a equipe do protótipo. O texto é fixo: vai igual a quem o recebe, e alguns vão também à gerência.

const DETALHES = { ...SEM_DETALHES, faltas: 0, atrasos: 2, turnosNaLicenca: 7 };
const dizer = (p: PessoaDosPrazos, tipo: LinhaDoPrazo['tipo'], onde: LojaDosPrazos, hoje = HOJE, mais: Partial<ContextoDoAviso> = {}): AvisoEscrito => {
  const loja = { ...onde, hoje };
  const l = linhasDaPessoa(p, loja, COM_VALORES).find((x) => x.tipo === tipo);
  if (!l) throw new Error(`${p.nome} não tem a linha ${tipo} em ${hoje}`);
  return escreverOAviso(l, { hoje, pessoa: p, loja, convencao: null, detalhes: DETALHES, comRecado: true, ...mais });
};
const doReajuste = (hoje: string, umPorCento: ContextoDoAviso['umPorCento'] = null): AvisoEscrito =>
  escreverOAviso(linhaDaConvencao(CONVENCAO, hoje, COM_VALORES)!, {
    hoje, pessoa: null, loja: { ...CENTRO, hoje }, convencao: null, detalhes: SEM_DETALHES, comRecado: true, umPorCento,
  });
/** O título e as frases, sem a última, que é sempre o caminho da tela. */
const lido = (a: AvisoEscrito): string[] => {
  const frases = a.detalhe.split('\n\n');
  expect(frases.pop()).toBe('Está em Pessoas › Prazos e sindicato.');
  return [a.titulo, ...frases];
};

describe('o aviso de cada prazo', () => {
  it('a experiência: o que o ponto mostra, até quando e a pergunta, sem opinião', () => {
    const ana = pessoa('ana');
    expect(lido(dizer(ana, 'exper', CENTRO))).toEqual([
      'Loja Centro · Ana Souza: a experiência completa 45 dias na quinta, 31/12', 'No ponto: nenhuma falta sem justificativa e 2 atrasos.',
      'Sem resposta, vira contrato normal no dia seguinte.', 'Renova ou encerra? Para renovar, o papel tem de estar assinado até quinta, 31/12.',
    ]);
    expect(dizer(ana, 'exper', CENTRO).acoes).toEqual(['renovar', 'encerrar', 'adiar']);
    // Sem o ponto lido, o aviso não diz "nenhuma".
    expect(lido(dizer(ana, 'exper', CENTRO, HOJE, { detalhes: SEM_DETALHES }))).toHaveLength(3);
    expect(lido(dizer(ana, 'exper', CENTRO, '2026-12-30'))[0]).toBe('Loja Centro · Ana Souza: a experiência completa 45 dias amanhã, quinta, 31/12');
    expect(lido(dizer(ana, 'exper', CENTRO, '2026-12-31'))).toEqual([
      'Loja Centro · Ana Souza: a experiência completa 45 dias hoje', expect.any(String), expect.any(String),
      'Renova ou encerra? Para renovar, o papel tem de estar assinado até hoje.',
    ]);
    // O dia passou sem resposta: já não se pergunta "renova?".
    expect(lido(dizer(ana, 'exper', CENTRO, '2027-01-01'))).toEqual([
      'Loja Centro · Ana Souza: os 45 dias da experiência acabaram na quinta, 31/12/2026',
      'Se o papel da renovação foi assinado até esse dia, anote. Se não foi, já é contrato normal, sem prazo.',
    ]);
    // Renovada: agora é ficar ou encerrar. E a que já diz as duas datas no contrato não pede papel nenhum.
    expect(lido(dizer(pessoa('gustavo'), 'exper', NORTE)).slice(-1)).toEqual(['Fica na equipe ou encerra?']);
    const sozinha = { ...ana, experiencia: { ...ana.experiencia!, renovaSozinha: true } };
    expect(lido(dizer(sozinha, 'exper', CENTRO)).slice(-2)).toEqual(['Sem resposta, segue até o 90º dia: o contrato já diz as duas datas.', 'Segue ou encerra?']);
    const encerra = { ...ana, experiencia: { ...ana.experiencia!, encerraEm: ana.experiencia!.fim1 } };
    expect(lido(dizer(encerra, 'exper', CENTRO))).toEqual([
      'Loja Centro · Ana Souza: a experiência encerra na quinta, 31/12', 'Falta registrar o desligamento, para o ponto e o acesso acabarem no dia certo.',
    ]);
    expect(dizer(encerra, 'exper', CENTRO).acoes).toEqual(['desligar', 'imprimir', 'recado_encerramento', 'adiar']);
  });

  it('as férias: até quando entregar o papel, os dias que servem e o que sai em dobro', () => {
    expect(lido(dizer(pessoa('bruno'), 'ferias', CENTRO))).toEqual([
      'Loja Centro · Bruno Nunes: o papel do aviso de férias tem de ser entregue até quarta, 30/12',
      'As férias têm de começar até sexta, 29/01/2027. Depois disso, uma parte sai em dobro.',
      'Os dias que ainda servem para começar: 27/01 (quarta), 28/01 (quinta) e 29/01 (sexta).', 'Combine o dia com a pessoa e me diga qual foi.',
    ]);
    expect(lido(dizer(pessoa('bruno'), 'ferias', CENTRO, '2026-12-30'))[0]).toBe('Loja Centro · Bruno Nunes: hoje é o último dia seguro para entregar o papel do aviso de férias');
    // Há mais dias do que cabem na mensagem: ela não diz que são só esses.
    expect(lido(dizer(pessoa('elisa'), 'ferias', CENTRO))[2]).toBe('Os primeiros dias que servem para começar: 28/01 (quinta), 29/01 (sexta) e 30/01 (sábado).');
    expect(lido(dizer(pessoa('davi'), 'ferias', NORTE))).toEqual([
      'Loja Norte · Davi Rocha: o papel do aviso de férias já devia ter sido entregue', 'Avisando hoje, as férias começam em quarta, 27/01/2027, e 16 dias saem em dobro.',
      'Combine o dia com a pessoa e me diga qual foi.',
    ]);
    // Sem a folga na Escala, o Regem não inventa os dias.
    const semFolga = lido(dizer({ ...pessoa('bruno'), folgas: null }, 'ferias', CENTRO));
    expect(semFolga[1]).toContain('Sem a folga de Bruno, só dá para dizer que o papel sai, no máximo, até');
    expect(semFolga.join(' ')).not.toMatch(/servem para começar/);
  });

  it('as férias com data: o papel e o pagamento', () => {
    const bruno: PessoaDosPrazos = { ...pessoa('bruno'), naEscala: [{ id: 'de1', comeca: '2027-01-27', termina: '2027-02-25', combinada: { id: 'c1', periodo: 1 } }] };
    expect(lido(dizer(bruno, 'papel', CENTRO, '2026-12-27'))).toEqual([
      'Loja Centro · Bruno Nunes: o papel das férias tem de ser entregue até amanhã, segunda, 28/12', 'De 27/01/2027 a 25/02/2027, 30 dias.', 'São duas vias, com a assinatura.',
    ]);
    expect(lido(dizer(bruno, 'papel', CENTRO))[0]).toBe('Loja Centro · Bruno Nunes: hoje é o último dia seguro para entregar o papel das férias');
    expect(lido(dizer(bruno, 'papel', CENTRO, '2026-12-29'))[0]).toBe('Loja Centro · Bruno Nunes: o papel das férias já devia ter sido entregue');
    // O valor das férias fica na tela do presidente: na mensagem, só as datas.
    expect(lido(dizer(bruno, 'pagar', CENTRO))).toEqual(['Loja Centro · Bruno Nunes: as férias têm de ser pagas até segunda, 25/01/2027', 'De 27/01/2027 a 25/02/2027, 30 dias.']);
    expect(lido(dizer(bruno, 'pagar', CENTRO, '2027-01-25'))[0]).toBe('Loja Centro · Bruno Nunes: as férias têm de ser pagas hoje');
    expect(lido(dizer(bruno, 'pagar', CENTRO, '2027-01-26'))[0]).toBe('Loja Centro · Bruno Nunes: o pagamento das férias já devia ter saído');
  });

  it('a rescisão: o último dia com banco, o que falta e o que o atraso custa', () => {
    const igor = pessoa('igor');
    const talvez = 'O exame de saída pode não ser preciso, se o último foi há menos de 135 dias: a clínica confirma.';
    const falta = ['A contabilidade ainda não mandou a conta.', `Também falta, no mesmo prazo: o exame de saída e entregar os papéis. ${talvez}`];
    expect(lido(dizer(igor, 'rescisao', CENTRO))).toEqual([
      'Loja Centro · Igor Martins: a rescisão tem de ser paga até quarta, 30/12', 'O prazo cai no feriado de Ano-Novo, e na véspera os bancos não atendem.', ...falta,
      'Atrasar custa um salário a mais, para a pessoa.',
    ]);
    const nosDias = (hoje: string) => lido(dizer(igor, 'rescisao', CENTRO, hoje));
    expect(nosDias('2026-12-30')[0]).toBe('Loja Centro · Igor Martins: hoje é o último dia seguro para pagar a rescisão');
    expect(nosDias('2026-12-31').slice(0, 2)).toEqual(['Loja Centro · Igor Martins: a rescisão tem de ser paga hoje', 'O último dia seguro era quarta, 30/12.']);
    expect(nosDias('2027-01-02')).toEqual([
      'Loja Centro · Igor Martins: o prazo da rescisão era sexta, 01/01', 'Pague hoje. Com o atraso, a loja deve um salário a mais para a pessoa: a contabilidade confirma.', ...falta,
    ]);
    // O exame de saída só se fala enquanto falta, e depois de pago ele continua no aviso.
    const comExame = { ...igor, rescisao: { ...igor.rescisao, contaEm: '2026-12-26', exameEm: '2026-12-27' } };
    expect(lido(dizer(comExame, 'rescisao', CENTRO)).slice(2)).toEqual(['Também falta, no mesmo prazo: entregar os papéis.', 'Atrasar custa um salário a mais, para a pessoa.']);
    const paga = { ...igor, rescisao: { ...igor.rescisao, contaEm: '2026-12-26', pagoEm: '2026-12-28', comComprovante: true } };
    expect(lido(dizer(paga, 'rescisao', CENTRO))).toEqual([
      'Loja Centro · Igor Martins: a rescisão está paga, e falta o exame de saída e entregar os papéis', 'O prazo é o mesmo do pagamento: sexta, 01/01/2027.', talvez,
    ]);
  });

  it('o exame de saída que a saúde e segurança já avisa não entra no aviso da rescisão, nem no botão', () => {
    const igor = pessoa('igor');
    const comASaude = { exameComASaude: true };
    const semOExame = dizer(igor, 'rescisao', CENTRO, HOJE, comASaude);
    expect(`${semOExame.titulo} ${semOExame.detalhe}`).not.toMatch(/exame/i);
    expect(lido(semOExame)[3]).toBe('Também falta, no mesmo prazo: entregar os papéis.');
    expect(semOExame.acoes).toEqual(expect.arrayContaining(['paguei', 'papeis_entregues']));
    expect(semOExame.acoes).not.toContain('exame_feito');
    expect(dizer(igor, 'rescisao', CENTRO).acoes).toContain('exame_feito');
    // Paga, com o comprovante: só os papéis.
    const paga = { ...igor, rescisao: { ...igor.rescisao, contaEm: '2026-12-26', pagoEm: '2026-12-28', comComprovante: true } };
    expect(dizer(paga, 'rescisao', CENTRO, HOJE, comASaude).titulo).toBe('Loja Centro · Igor Martins: a rescisão está paga, e falta entregar os papéis');
    // Nos outros prazos, nada muda.
    expect(dizer(pessoa('ana'), 'exper', CENTRO, HOJE, comASaude)).toEqual(dizer(pessoa('ana'), 'exper', CENTRO));
  });

  it('o afastamento que soma: nunca o motivo', () => {
    expect(lido(dizer(pessoa('fabio'), 'afasta', NORTE))).toEqual([
      'Loja Norte · Fábio Lima: 13 dias de afastamento em 60', 'Se voltar a se afastar pelo mesmo motivo até sexta, 08/01/2027, do 16º dia em diante é com a Previdência.',
      'O Regem não sabe se é o mesmo motivo, e não guarda: a contabilidade confirma com os atestados.',
    ]);
  });

  it('a licença do pai: as datas, os turnos e a data prevista que passou', () => {
    const otavio = pessoa('otavio');
    const daLicenca = 'São 10 dias, até sexta, 29/01/2027. É a data prevista. No dia certo, o Regem refaz a conta.';
    expect(lido(dizer(otavio, 'pai', CENTRO))).toEqual([
      'Loja Centro · Otávio Reis: a licença do pai começa na quarta, 20/01/2027', daLicenca, '7 turnos ficam sem gente.', 'Cubra os turnos até terça, 05/01/2027.',
    ]);
    expect(lido(dizer(otavio, 'pai', CENTRO, '2027-01-05')).slice(-1)).toEqual(['Hoje é o último dia seguro para cobrir os turnos.']);
    expect(lido(dizer(otavio, 'pai', CENTRO, '2027-01-06')).slice(-1)).toEqual(['7 turnos ficam sem gente.']);
    expect(lido(dizer(otavio, 'pai', CENTRO, '2027-01-21'))).toEqual([
      'Loja Centro · Otávio Reis: a data prevista do nascimento já passou', 'Quando souber o dia, me diga: eu refaço as datas da licença do pai.',
    ]);
    const nasceu = { ...otavio, licenca: { ...otavio.licenca!, dia: '2027-01-19', certa: true } };
    expect(lido(dizer(nasceu, 'pai', CENTRO, '2027-01-20')).slice(0, 2)).toEqual([
      'Loja Centro · Otávio Reis: a licença do pai começou na terça, 19/01', 'São 10 dias, até quinta, 28/01. É a data certa.',
    ]);
  });

  it('o piso e o reajuste, que são só do presidente', () => {
    expect(lido(dizer(pessoa('elisa'), 'piso', CENTRO))).toEqual([
      'Loja Centro · Elisa Prado: o salário está abaixo do piso da convenção', 'A contabilidade confirma qual piso vale para a função.',
      'Peça a correção até segunda, 04/01/2027, para entrar no pagamento de quinta, 07/01/2027.',
    ]);
    expect(lido(dizer(pessoa('elisa'), 'piso', CENTRO, '2027-01-05')).slice(-1)).toEqual(['Peça a correção hoje, para entrar no pagamento de quinta, 07/01.']);
    const perto = 'O contrato que termina de 30/01/2027 a 28/02/2027 custa um salário a mais. O aviso prévio conta.';
    expect(lido(doReajuste('2026-12-31', { centavos: 14_190, faltam: 2 }))).toEqual([
      'Reajuste da equipe (data-base) na segunda, 01/03/2027', 'Onde vale: as duas lojas. É em 60 dias.', 'Falta guardar o índice e o piso de 2027.',
      expect.stringMatching(/^Cada 1% a mais custa cerca de R\$\s141,90 por mês em salário, sem os encargos\. Falta o salário de 2 pessoas nesta conta\.$/), perto,
    ]);
    expect(lido(doReajuste('2027-02-22', { centavos: 14_190, faltam: 0 }))[3]).toMatch(/sem os encargos\.$/);
    expect(lido(doReajuste('2027-01-30'))).toHaveLength(4);
    expect(lido(doReajuste('2027-03-01', { centavos: 14_190, faltam: 0 }))).toEqual([
      'Reajuste da equipe (data-base) hoje', 'Onde vale: as duas lojas.', 'A folha já sai com o índice e o piso de 2027? Confira com a contabilidade.',
    ]);
  });
});

describe('o que não pode falhar', () => {
  it('em 300 dias, nenhum aviso traz valor, o porquê de alguém se afastar ou frase quebrada', () => {
    const vistos = new Set<string>();
    for (let n = 0; n < 300; n++) {
      const hoje = somarDias(HOJE, n);
      for (const x of EQUIPE)
        for (const l of linhasDaPessoa(x.p, { ...x.loja, hoje }, COM_VALORES)) {
          if (!avisoDeHoje(l, DE_FABRICA, hoje)) continue;
          const a = escreverOAviso(l, { hoje, pessoa: x.p, loja: { ...x.loja, hoje }, convencao: null, detalhes: DETALHES, comRecado: true });
          vistos.add(l.tipo);
          const tudo = `${a.titulo}.\n${a.detalhe}`;
          expect(tudo).not.toMatch(/R\$|undefined|null|NaN|gravid|gestan|doenç|deficiên|motivo do afastamento|—|\s\.|\.\.| {2}/i);
          expect(a.titulo).toMatch(new RegExp(`^${x.loja.nome} · ${x.p.nome}: \\S.*[^.]$`));
          expect(a.titulo.length).toBeLessThanOrEqual(130);
          for (const frase of a.detalhe.split('\n\n')) expect(frase).toMatch(/^[A-Z0-9É].*[.?]$/s);
          expect(a.acoes.length).toBeGreaterThan(1);
          // Só fala da pessoa do prazo.
          for (const outra of EQUIPE) if (outra.p.id !== x.p.id) expect(tudo).not.toContain(outra.p.nome.split(' ')[0]);
        }
    }
    expect([...vistos].sort()).toEqual(['afasta', 'exper', 'ferias', 'pai', 'piso', 'rescisao']);
  });

  it('um nome de cadastro não vira link, formatação nem linha nova', () => {
    const a = dizer({ ...pessoa('ana'), nome: '*Ana*\nhttps://golpe.example/x' }, 'exper', { ...CENTRO, nome: '_Loja_ www.golpe.example' });
    expect(a.titulo).not.toMatch(/https?:|www\.|[*_\n]/);
  });
});
