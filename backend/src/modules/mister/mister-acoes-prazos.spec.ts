import { dialogoDa } from '../prazos-pessoas/dialogos-da-gaveta';
import { ANOTAVEIS, DECISOES } from '../prazos-pessoas/dto/prazos-pessoas.dto';
import { CENTRO, COM_VALORES, CONVENCAO, daqui, EQUIPE, HOJE, pessoa, RIO } from '../prazos-pessoas/equipe-do-prototipo.teste-spec';
import { ACOES as BOTOES_DA_TELA, corpoDaGaveta, pedePin, SEM_DETALHES, type ChaveDaAcao, type ContextoDaGaveta } from '../prazos-pessoas/gaveta-do-prazo';
import { linhaDaConvencao, linhasDaPessoa, NADA_FEITO, type LinhaDoPrazo, type PessoaDosPrazos } from '../prazos-pessoas/linhas-dos-prazos';
import { ASSUNTOS_DO_RECADO, textoDoRecado, tituloDoRecado, type AssuntoDoRecado, type Recado } from '../prazos-pessoas/recados';
import { ACOES, conferirAcao, sigaDaAcao, TEXTOS_DAS_ACOES } from './mister-acoes';
import { podeFazer, recusaPeloPerfil, type PerfilDaAcao } from './mister-acoes-perfil';
import {
  acaoDoBotao, ACOES_DOS_PRAZOS, apresentacaoDosPrazos, botaoDaGaveta, conferirPrazos, DEFINICOES_DOS_PRAZOS, diaDoDialogo, fraseDaDecisao, fraseDaLicenca, fraseDasFerias,
  fraseDoAnotado, fraseDoComprovante, motivoDaRecusaDosPrazos, oQueAindaFalta, pedidoComOComprovante, pedidoDaGorjeta, pedidoDaLicenca, pedidoDoDialogo, pedidoDoRecado,
  pedidoSemOComprovante, perguntaDosPrazos, recusadaNosPrazos, sigaDosPrazos, soDoPresidenteNosPrazos, TEXTOS_DOS_PRAZOS_NO_MISTER as T, type AcaoDosPrazos,
  type ParametrosDosPrazos, type PedidoDosPrazos,
} from './mister-acoes-prazos';
import { podeAprender } from './mister-aprendizado';
import { areaDoProcedimento } from './mister-areas';
import { TEXTOS_DO_PIN_FALADO } from './mister-pin-falado';
import { lerPassos } from './mister-plano';
import { CAMPOS_DOS_PRAZOS, O_QUE_SE_ANOTA } from './mister-prazos-ferramentas';
import { TEXTOS_DA_PROPOSTA } from './mister-procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER ANOTA DOS PRAZOS E DA GORJETA (D5), só a regra: o que a IA pode pedir, quem pode, o que a mensagem mostra e o que ela diz
// depois. Com o banco e os botões de verdade: `mister-prazos-pg.spec.ts`.

/** O corpo de uma mensagem com botões ou com link (Meta), e o título de um botão. */
const CABE = 1024;
const NO_BOTAO = 20;
const RITA = 'Rita Moraes, Contábil Horizonte';

const vazios = (acao: string): Record<string, unknown> => ({
  acao, pessoaDoPrazo: '', oQueAnotar: '', qualPrazo: '', diaDoPrazo: '', decisaoDoPrazo: '', diasDeFerias: '', recadoSobre: '', mesDaGorjeta: '', loja: '',
});
const pedir = (acao: AcaoDosPrazos, campos: Record<string, unknown> = {}) => conferirPrazos(acao, { ...vazios(acao), ...campos });
const parametros = (acao: AcaoDosPrazos, campos: Record<string, unknown> = {}): ParametrosDosPrazos => {
  const r = pedir(acao, campos);
  if ('erro' in r) throw new Error(`${acao}: ${r.erro}`);
  return r.parametros;
};
const erro = (acao: AcaoDosPrazos, campos: Record<string, unknown> = {}): string | null => {
  const r = pedir(acao, campos);
  return 'erro' in r ? r.erro : null;
};

describe('o que a IA pode pedir', () => {
  it('as listas são as da tela, e cada valor está explicado no campo dele', () => {
    const { oQueAnotar, decisaoDoPrazo, recadoSobre } = CAMPOS_DOS_PRAZOS;
    expect([oQueAnotar.enum, decisaoDoPrazo.enum, recadoSobre.enum]).toEqual([[...ANOTAVEIS, 'adiar'], [...DECISOES], [...ASSUNTOS_DO_RECADO]]);
    for (const campo of [oQueAnotar, decisaoDoPrazo, recadoSobre]) {
      const sem = campo.enum.filter((v) => !new RegExp(`\\b${v}\\b`).test(campo.description));
      expect(sem).toEqual([]);
    }
  });

  it('o campo vazio é "não disse": cada pedido diz o que falta, e nunca inventa', () => {
    expect(ACOES_DOS_PRAZOS.map((a) => [a, erro(a)])).toEqual([
      ['prazo_anotar', T.digaOQue], ['prazo_decidir', T.digaQuem], ['prazo_ferias', T.digaQuem], ['prazo_licenca', T.digaQuem], ['rescisao_paga', T.digaQuem],
      ['prazo_recado', T.digaOAssunto], ['gorjeta_fechar', null],
    ]);
    const ana = { pessoaDoPrazo: '  Ana   Souza ' };
    expect([
      erro('prazo_anotar', { oQueAnotar: 'exame_feito' }), erro('prazo_anotar', { ...ana, oQueAnotar: 'demitir' }), erro('prazo_anotar', { ...ana, oQueAnotar: 'adiar', qualPrazo: 'gravidez' }),
      erro('prazo_decidir', ana), erro('prazo_ferias', ana), erro('prazo_licenca', ana), erro('prazo_recado', { recadoSobre: 'piso' }),
      erro('prazo_anotar', { ...ana, oQueAnotar: 'exame_feito', diaDoPrazo: '2026-02-30' }), erro('gorjeta_fechar', { mesDaGorjeta: '2026-13' }),
    ]).toEqual([T.digaQuem, T.digaOQue, T.digaQual, T.digaADecisao, T.digaODiaDasFerias, T.digaODiaDaLicenca, T.digaQuem, T.diaInvalido, T.mesInvalido]);
  });

  it('o pedido certo leva o nome como a pessoa disse, e só o que aquela ação usa', () => {
    const ana = { pessoaDoPrazo: '  Ana   Souza ' };
    expect(parametros('prazo_anotar', { ...ana, oQueAnotar: 'exame_feito', diaDoPrazo: '2026-12-27' })).toEqual({ acao: 'prazo_anotar', pessoa: 'Ana Souza', oQue: 'exame_feito', qual: null, dia: '2026-12-27' });
    // O reajuste é da equipe inteira: o nome que a IA mandar junto não muda nada.
    expect(parametros('prazo_anotar', { ...ana, oQueAnotar: 'reajuste_feito' })).toMatchObject({ pessoa: null, oQue: 'reajuste_feito' });
    expect(parametros('prazo_anotar', { oQueAnotar: 'adiar', qualPrazo: 'reajuste', diaDoPrazo: '2027-01-10' })).toMatchObject({ pessoa: null, oQue: 'adiar', qual: 'reajuste' });
    expect(parametros('prazo_decidir', { ...ana, decisaoDoPrazo: 'renovar' })).toEqual({ acao: 'prazo_decidir', pessoa: 'Ana Souza', decisao: 'renovar', dia: null });
    expect(parametros('prazo_ferias', { ...ana, diaDoPrazo: '2027-01-27', diasDeFerias: 30 })).toEqual({ acao: 'prazo_ferias', pessoa: 'Ana Souza', dia: '2027-01-27', dias: 30 });
    expect(parametros('prazo_ferias', { ...ana, diaDoPrazo: '2027-01-27', diasDeFerias: -3 })).toMatchObject({ dias: null });
    expect(parametros('prazo_recado', { ...ana, recadoSobre: 'convencao', diaDoPrazo: '2027-01-27' })).toEqual({ acao: 'prazo_recado', assunto: 'convencao', pessoa: null, dia: null });
    expect(parametros('prazo_recado', { ...ana, recadoSobre: 'rescisao', diaDoPrazo: '2027-01-27' })).toMatchObject({ dia: null });
    expect(parametros('prazo_recado', { ...ana, recadoSobre: 'custo', diaDoPrazo: '2027-01-27' })).toMatchObject({ dia: '2027-01-27' });
    expect(parametros('gorjeta_fechar', { mesDaGorjeta: '2026-11' })).toEqual({ acao: 'gorjeta_fechar', mes: '2026-11' });
    // Pela porta de `propor_acao`, igual.
    expect(conferirAcao('prazo_licenca', { ...vazios('prazo_licenca'), pessoaDoPrazo: 'Otávio', diaDoPrazo: '2027-01-20' })).toMatchObject({
      parametros: { acao: 'prazo_licenca', pessoa: 'Otávio', dia: '2027-01-20' },
    });
  });

  it('o toque vale 10 minutos, o PIN 15, e o comprovante da rescisão espera 72 horas', () => {
    expect(ACOES_DOS_PRAZOS.map((a) => [a, DEFINICOES_DOS_PRAZOS[a].nivel, DEFINICOES_DOS_PRAZOS[a].prazoMin])).toEqual([
      ['prazo_anotar', 'botao', 10], ['prazo_decidir', 'pin', 15], ['prazo_ferias', 'botao', 10], ['prazo_licenca', 'botao', 10], ['rescisao_paga', 'botao', 72 * 60],
      ['prazo_recado', 'pin', 15], ['gorjeta_fechar', 'pin', 15],
    ]);
  });

  it('todo botão da gaveta que o Mister faz pede o PIN quando a tela pede, e só então', () => {
    const doMister: ChaveDaAcao[] = [...ANOTAVEIS, ...DECISOES, 'adiar', 'paguei', ...BOTOES_DA_TELA.filter((c) => c.startsWith('recado_'))];
    expect(doMister.map((c) => [c, DEFINICOES_DOS_PRAZOS[acaoDoBotao(c)].nivel === 'pin'])).toEqual(doMister.map((c) => [c, pedePin(c)]));
    // De volta: o que se pediu acha o mesmo botão.
    for (const oQue of O_QUE_SE_ANOTA) expect(botaoDaGaveta({ acao: 'prazo_anotar', pessoa: 'Ana', oQue, qual: null, dia: null })!.chave).toBe(oQue);
    for (const decisao of DECISOES) expect(botaoDaGaveta({ acao: 'prazo_decidir', pessoa: 'Ana', decisao, dia: null })).toEqual({ chave: decisao, tipos: ['exper'] });
    expect(botaoDaGaveta({ acao: 'prazo_anotar', pessoa: 'Ana', oQue: 'adiar', qual: 'ferias', dia: null })).toEqual({ chave: 'adiar', tipos: ['ferias', 'papel', 'pagar'] });
    expect(ASSUNTOS_DO_RECADO.map((a) => botaoDaGaveta({ acao: 'prazo_recado', assunto: a, pessoa: 'Ana', dia: null })?.chave ?? null)).toEqual(
      ASSUNTOS_DO_RECADO.map((a) => (a === 'custo' || a === 'convencao' ? null : `recado_${a}`)),
    );
  });
});

describe('quem pode', () => {
  const com = (nivel: string, permissoes: Record<string, unknown> | null = null): PerfilDaAcao => ({ nivel, verValores: true, permissoes: permissoes as any });
  const PONTO = { ponto_gerencial: true };
  const SO_DELE: AcaoDosPrazos[] = ['prazo_decidir', 'rescisao_paga', 'prazo_recado', 'gorjeta_fechar'];

  it('decidir, pagar, falar com a contabilidade e fechar a gorjeta são só do presidente, qualquer que seja o perfil da gerência', () => {
    expect(ACOES_DOS_PRAZOS.filter((a) => soDoPresidenteNosPrazos(a))).toEqual(SO_DELE);
    expect(ACOES_DOS_PRAZOS.filter((a) => podeFazer(com('presidente'), ACOES[a]))).toEqual([...ACOES_DOS_PRAZOS]);
    const tudo = { ponto_gerencial: true, ver_financeiro: true, financeiro: true, delivery: true };
    expect(ACOES_DOS_PRAZOS.filter((a) => podeFazer(com('gerente', tudo), ACOES[a]))).toEqual(['prazo_anotar', 'prazo_ferias', 'prazo_licenca']);
    expect(ACOES_DOS_PRAZOS.filter((a) => podeFazer(com('gerente', { delivery: true }), ACOES[a]))).toEqual([]);
    expect(ACOES_DOS_PRAZOS.filter((a) => podeFazer(com('supervisao', tudo), ACOES[a]))).toEqual([]);
  });

  it('a recusa diz de quem é, e o motivo é o perfil', () => {
    expect(recusaPeloPerfil(com('gerente', PONTO), 'gorjeta_fechar')).toMatchObject({ erro: 'Quem fecha a gorjeta do mês é o presidente.', motivo: { motivo: 'perfil', quemPode: 'o presidente' } });
    expect(recusaPeloPerfil(com('gerente', {}), 'prazo_ferias')).toMatchObject({ erro: T.semAcesso, motivo: { motivo: 'perfil' } });
    expect(recusaPeloPerfil(com('gerente', PONTO), 'prazo_ferias')).toBeNull();
    expect(recusaPeloPerfil(com('presidente'), 'gorjeta_fechar')).toBeNull();
  });

  it('não entram num plano, não viram exemplo e ficam na área das pessoas', () => {
    for (const acao of ACOES_DOS_PRAZOS) {
      expect(lerPassos([{ acao: 'aceitar_pedido', numero: '1' }, { acao }])).toEqual({ erro: expect.stringContaining('os prazos da equipe e a gorjeta vão num pedido à parte') });
      expect([acao, podeAprender(acao), areaDoProcedimento(acao)]).toEqual([acao, false, 'Pessoas']);
    }
  });
});

const contexto = (p: PessoaDosPrazos | null, hoje: string): ContextoDaGaveta => ({
  hoje, pessoa: p, loja: { ...CENTRO, hoje }, convencao: null, detalhes: SEM_DETALHES, comValores: true, ehPresidente: true, comRecado: true,
});
/** O "Vou fazer" de um botão da gaveta, como o serviço o monta. */
const pedidoDe = (chave: ChaveDaAcao, l: LinhaDoPrazo, p: PessoaDosPrazos | null, hoje: string, dito: string | null = null): PedidoDosPrazos => {
  const dialogo = dialogoDa(chave, l, contexto(p, hoje))!;
  const d = diaDoDialogo(dialogo, dito ?? (dialogo.dia ? (dialogo.dia.valor ?? dialogo.dia.max) : null));
  if ('erro' in d) throw new Error(d.erro);
  return pedidoDoDialogo({ alvo: `prazo:${l.id}`, dialogo, dia: d.dia, dito: dito !== null, hoje, parametros: { acao: acaoDoBotao(chave), linha: l.id, chave, quem: p?.nome.split(' ')[0] ?? '', versao: 'v1' } });
};
const linhaDe = (p: PessoaDosPrazos, tipo: LinhaDoPrazo['tipo'], hoje = HOJE): LinhaDoPrazo => linhasDaPessoa(p, { ...CENTRO, hoje }, COM_VALORES).find((x) => x.tipo === tipo)!;

describe('o que a mensagem mostra', () => {
  it('renovar: o mesmo diálogo da tela, com o caminho escrito no lugar de "aqui"', () => {
    const r = pedidoDe('renovar', linhaDe(pessoa('ana'), 'exper'), pessoa('ana'), HOJE);
    expect(r.resumo).toBe(
      [
        'Renovar a experiência de Ana?', 'Vai até: domingo, 14/02/2027', 'Assinar até: quinta, 31/12', 'Quem informa o governo: A contabilidade, com estas datas',
        'É a única renovação que a lei permite. O papel para assinar fica pronto em Pessoas › Prazos e sindicato.',
      ].join('\n'),
    );
    expect(r.parametros).toMatchObject({ acao: 'prazo_decidir', linha: 'exper_ana', chave: 'renovar', quem: 'Ana', versao: 'v1', dia: null, datas: ['Vai até: domingo, 14/02/2027', 'Assinar até: quinta, 31/12'], confirmar: 'Renovar' });
  });

  it('o dia que ninguém disse é o da tela, e a mensagem avisa que dá para mudar', () => {
    const igor = pessoa('igor');
    const l = linhaDe(igor, 'rescisao');
    expect(pedidoDe('exame_feito', l, igor, HOJE).resumo).toContain('hoje, 28/12\nSe for outro dia, me diga qual.');
    const dito = pedidoDe('exame_feito', l, igor, HOJE, '2026-12-26');
    expect([dito.resumo.includes('sábado, 26/12'), dito.resumo.includes('Se for outro dia'), dito.parametros.dia]).toEqual([true, false, '2026-12-26']);
  });

  it('o dia fora do que a tela aceita volta com a faixa; o dia que não cabe no pedido, também', () => {
    const d = dialogoDa('exame_feito', linhaDe(pessoa('igor'), 'rescisao'), contexto(pessoa('igor'), HOJE))!;
    expect(diaDoDialogo(d, '2027-05-01')).toEqual({ erro: expect.stringMatching(/^".+" aceita um dia de \d{2}\/\d{2}\/\d{4} a 28\/12\/2026\. Confirme com a pessoa\.$/) });
    expect(diaDoDialogo({ dia: { rotulo: 'Assinada em', min: '2026-11-17', max: '2026-12-31', valor: null } }, null)).toEqual({ erro: 'Falta o dia de "Assinada em". Pergunte à pessoa.' });
    expect([diaDoDialogo({ dia: null }, '2026-12-28'), diaDoDialogo({ dia: null }, null)]).toEqual([{ erro: T.naoPedeDia }, { dia: null }]);
  });

  it('em qualquer dia, todo diálogo cabe numa mensagem com botões, sem id, sem "aqui" e sem buraco', () => {
    const marcada = { id: 'de1', comeca: '2027-01-27', termina: '2027-02-25', combinada: { id: 'f1', periodo: 1 } };
    const gente: PessoaDosPrazos[] = [
      ...EQUIPE.map((x) => x.p), { ...pessoa('bruno'), naEscala: [marcada] }, { ...pessoa('igor'), rescisao: { ...NADA_FEITO, contaEm: '2026-12-23' } },
      { ...pessoa('ana'), nome: 'Maximiliana Vasconcelos de Albuquerque', experiencia: { ...pessoa('ana').experiencia!, renovada: true } },
      { ...pessoa('ana'), experiencia: { ...pessoa('ana').experiencia!, renovaSozinha: true } },
      { ...pessoa('otavio'), licenca: { dia: '2026-12-20', certa: true, anotadaEm: '2026-12-21' } },
    ];
    const vistas = new Set<string>();
    for (let n = 0; n <= 400; n += 5) {
      const hoje = daqui(n);
      const linhas: [LinhaDoPrazo, PessoaDosPrazos | null][] = gente.flatMap((p) => linhasDaPessoa(p, { ...CENTRO, hoje }, COM_VALORES).map((l): [LinhaDoPrazo, PessoaDosPrazos] => [l, p]));
      const base = linhaDaConvencao(CONVENCAO, hoje, COM_VALORES);
      if (base) linhas.push([base, null]);
      for (const [l, p] of linhas)
        for (const { chave } of corpoDaGaveta(l, contexto(p, hoje)).acoes) {
          if (!dialogoDa(chave, l, contexto(p, hoje)) || ['paguei', 'nasceu', 'desfazer_ferias'].includes(chave)) continue;
          vistas.add(chave);
          const r = pedidoDe(chave, l, p, hoje);
          const onde = `${chave} em ${l.id}, ${hoje}`;
          const texto = perguntaDosPrazos(r.resumo, DEFINICOES_DOS_PRAZOS[acaoDoBotao(chave)].prazoMin);
          expect([onde, texto.length <= CABE, String(r.parametros.confirmar).length <= NO_BOTAO]).toEqual([onde, true, true]);
          expect([onde, texto.match(/undefined|null|NaN|\baqui\b|_|[—–]/)]).toEqual([onde, null]);
        }
    }
    expect([...ANOTAVEIS, ...DECISOES, 'adiar'].filter((c) => !vistas.has(c))).toEqual([]);
  });

  it('a licença do pai: pela data prevista ainda vai mudar; pela certa, não', () => {
    const l = (dia: string) => pedidoDaLicenca({ pessoaId: 'x', quem: 'Otávio', dia, hoje: HOJE, versao: 'v' });
    // Nascendo em 2027, a regra nova: 10 dias.
    expect(l('2027-01-20').resumo.split('\n')).toEqual([
      'Anotar a licença de Otávio?', 'Data prevista: quarta, 20/01/2027', 'Licença: 10 dias, de 20/01/2027 a 29/01/2027', 'Quando nascer, me diga o dia certo, e eu refaço a conta.', 'Guardo só a data.',
    ]);
    expect(l(HOJE).resumo.split('\n').slice(1, 3)).toEqual(['Nasceu em: hoje, 28/12', expect.stringMatching(/^Licença: 5 dias, de 28\/12\/2026 a/)]);
    expect(fraseDaLicenca('Otávio', '2027-01-20', HOJE)).toBe(
      'Anotado: pela data prevista, a licença de Otávio vai de 20/01/2027 a 29/01/2027, 10 dias. O último dia seguro para cobrir os turnos é terça, 05/01/2027.',
    );
  });

  it('o comprovante: antes dele, a mensagem só pede o arquivo; com ele, pergunta se é este', () => {
    const o = { linha: 'rescisao_igor', quem: 'Igor', dia: '2026-12-27', hoje: HOJE };
    const antes = pedidoSemOComprovante(o);
    expect(perguntaDosPrazos(antes.resumo, DEFINICOES_DOS_PRAZOS.rescisao_paga.prazoMin)).toBe(
      'Guardar o comprovante da rescisão de Igor?\nPago em: domingo, 27/12\nFalta o comprovante: me mande a foto ou o PDF.\n\nA pergunta vale por 72 horas.',
    );
    expect(antes.parametros).toMatchObject({ espera: 'comprovante', dia: '2026-12-27' });
    const depois = pedidoComOComprovante({ ...o, versao: 'v2', midia: '123456', hash: 'abc', nome: 'comprovante.pdf' });
    // A mesma chave: o arquivo que chega toma o lugar da pergunta, e não abre outra.
    expect([depois.alvo, depois.parametros.espera, depois.parametros.midia]).toEqual([antes.alvo, undefined, '123456']);
    expect(depois.resumo.split('\n')[0]).toBe('Guardar este arquivo como o comprovante da rescisão de Igor?');
  });

  it('fechar a gorjeta: a conta da tela, com a loja quando há mais de uma', () => {
    const fechar = { titulo: 'Fechar novembro?', linhas: [{ nome: 'Para dividir', valor: 'R$ 8.426,40' }, { nome: 'Entre', valor: '7 pessoas' }], texto: 'Cada pessoa passa a ver a parte dela.' };
    const pagina = (lojas: number, l: Record<string, unknown> | null) => ({ mes: '2026-11', lojas: Array.from({ length: lojas }), loja: l && { id: 'l1', nome: 'Loja Centro', conferir: [], ...l } }) as any;
    const pronta = { versao: 'v', fechar };
    expect(pedidoDaGorjeta(pagina(2, pronta))).toMatchObject({
      alvo: 'gorjeta:l1:2026-11', parametros: { acao: 'gorjeta_fechar', loja: 'l1', mes: '2026-11', versao: 'v', confirmar: 'Fechar o mês' },
      resumo: 'Fechar novembro?\nLoja: Loja Centro\nPara dividir: R$ 8.426,40\nEntre: 7 pessoas\nCada pessoa passa a ver a parte dela.',
    });
    expect((pedidoDaGorjeta(pagina(1, pronta)) as PedidoDosPrazos).resumo).not.toContain('Loja:');
    // Sem o que fechar, volta o que falta, com as palavras da tela.
    const falta = { versao: 'v', fechar: null, topo: { titulo: 'Falta uma coisa para fechar', texto: 'Veja abaixo.' }, conferir: [{ falta: true, titulo: 'Horas de Helena', texto: 'Sem a saída em 14/11.' }, { falta: false, titulo: 'A folha', texto: 'Já foi?' }] };
    expect([pedidoDaGorjeta(pagina(1, falta)), pedidoDaGorjeta(pagina(1, null))]).toEqual([
      { erro: 'Falta uma coisa para fechar. Veja abaixo. Horas de Helena: Sem a saída em 14/11.' }, { erro: 'Nenhuma loja tem taxa de serviço para dividir nesse mês.' },
    ]);
  });
});

describe('o recado à contabilidade', () => {
  const RECADOS: Recado[] = [
    { assunto: 'rescisao', pessoa: 'Igor Martins', saiuEm: '2026-12-22', prazo: '2027-01-01', porque: 'É feriado, e na véspera os bancos não atendem.', seguro: '2026-12-30', contaChegou: false },
    { assunto: 'previdencia', pessoa: 'Fábio Lima', dias: 13, quais: pessoa('fabio').afastamentos },
    { assunto: 'piso', pessoa: 'Elisa Prado', funcao: 'Garçonete', salario: 185000, piso: RIO.piso, pisoEspecial: RIO.especial, pagamento: '2027-01-07', desde: '2026-03-01' },
    { assunto: 'dados', pessoa: 'Helena Castro', falta: 'o dia da admissão e o salário' }, { assunto: 'custo', pessoa: 'Bruno Nunes', dia: HOJE },
    { assunto: 'convencao', atual: 'Bares e restaurantes do Rio, 2026/2028' },
    { assunto: 'ferias', pessoa: 'Bruno Nunes', comeca: '2027-01-27', termina: '2027-02-25', dias: 30, periodo: { inicio: '2025-03-04', fim: '2026-03-03' }, pagarAte: '2027-01-25' },
    { assunto: 'renovacao', pessoa: 'Ana Souza', entrou: '2026-11-17', vaiAte: '2027-02-14' }, { assunto: 'encerramento', pessoa: 'Ana Souza', fim: '2026-12-31', pagarAte: '2027-01-08' },
  ];
  const doRecado = (assunto: AssuntoDoRecado, texto: string, titulo = 'Avisar a contabilidade?') =>
    pedidoDoRecado({ assunto, de: 'linha', dia: null, quem: 'Ana', r: { versao: 'v', titulo, para: RITA, texto, porQuePin: 'Vai o nome de uma pessoa da equipe. Por isso pede o PIN.' } });
  /** A mensagem inteira, do jeito que sai com o link, também para quem ligou o PIN falado. */
  const comOLink = (mensagem: string): string => `${TEXTOS_DAS_ACOES.linkDaAcao(mensagem, '23:59')}\n\n${TEXTOS_DO_PIN_FALADO.noLink}`;

  it('a mensagem mostra o recado inteiro; a proposta guarda só o assunto, de quem é e para quem vai', () => {
    expect(RECADOS.map((r) => r.assunto).sort()).toEqual([...ASSUNTOS_DO_RECADO].sort());
    for (const r of RECADOS) {
      const texto = textoDoRecado(r, RITA, HOJE);
      const p = doRecado(r.assunto, texto, tituloDoRecado(r));
      if ('erro' in p) throw new Error(`${r.assunto}: ${p.erro}`);
      expect([r.assunto, p.mensagem.includes(texto), p.mensagem.includes('quem manda é você'), comOLink(p.mensagem).length <= CABE]).toEqual([r.assunto, true, true, true]);
      expect([r.assunto, JSON.stringify(p.parametros).includes(texto.slice(12, 40))]).toEqual([r.assunto, false]);
      expect(p.parametros).toMatchObject({ acao: 'prazo_recado', assunto: r.assunto, de: 'linha', versao: 'v', para: RITA });
    }
  });

  it('o maior que cabe ainda sai com o link do PIN; o que passa vai para a tela', () => {
    let letras = 900;
    while (letras > 0 && 'erro' in doRecado('dados', 'a'.repeat(letras))) letras--;
    const maior = doRecado('dados', 'a'.repeat(letras));
    if ('erro' in maior) throw new Error(maior.erro);
    expect([letras > 600, comOLink(maior.mensagem).length <= CABE, comOLink(maior.mensagem).length > CABE - 40]).toEqual([true, true, true]);
    expect(doRecado('dados', 'a'.repeat(letras + 1))).toEqual({ erro: T.recadoComprido });
    // Com muito acento o endereço cresce antes do texto.
    expect(doRecado('dados', 'ã'.repeat(310))).toEqual({ erro: T.recadoComprido });
  });
});

describe('o que ele diz depois', () => {
  it('o "Vou fazer" nunca diz que já fez, e o começo é o de cada uma', () => {
    for (const a of ACOES_DOS_PRAZOS) {
      expect([a, sigaDaAcao(a)]).toEqual([a, sigaDosPrazos(a)]);
      expect([a, /[Nn]ão diga que/.test(sigaDosPrazos(a)), /PIN/.test(sigaDosPrazos(a))]).toEqual([a, true, ACOES[a].nivel === 'pin']);
      expect(TEXTOS_DA_PROPOSTA.autorizada(a)).toMatch(/(ndo) agora…$/);
      expect(recusadaNosPrazos(a)).toMatch(/^Certo, /);
    }
    expect([recusadaNosPrazos('rescisao_paga', {}), recusadaNosPrazos('rescisao_paga', { midia: '1' })]).toEqual([
      'Certo, não anotei o pagamento.', 'Certo, não guardei este arquivo. Para mandar outro, me diga que pagou a rescisão.',
    ]);
  });

  it('as frases do "Feito"', () => {
    expect(O_QUE_SE_ANOTA.map((o) => fraseDoAnotado(o, 'Bruno', HOJE, HOJE)).filter((f) => !/^Anotado: .+\.$/.test(f) || /undefined|null/.test(f))).toEqual([]);
    expect(fraseDoAnotado('papel_entregue', 'Bruno', HOJE, HOJE)).toBe('Anotado: o papel das férias de Bruno foi entregue hoje.');
    expect(fraseDoAnotado('exame_feito', 'Igor', '2026-12-22', HOJE)).toBe('Anotado: o exame de saída de Igor foi feito na terça, 22/12.');
    expect(fraseDaDecisao('renovar', 'Ana', null, ['Vai até: domingo, 14/02/2027'], HOJE)).toBe(
      'Anotado: a experiência de Ana foi renovada.\nVai até: domingo, 14/02/2027\nO papel para imprimir está em Pessoas › Prazos e sindicato.',
    );
    expect(fraseDaDecisao('renovou_a_tempo', 'Ana', '2026-12-22', [], HOJE)).toBe('Anotado: a renovação de Ana foi assinada na terça, 22/12.');
    expect(fraseDasFerias('Combinado: Bruno sai da Escala de 27/01/2027 a 25/02/2027.', ['Entregar o papel até: segunda, 28/12', 'Volta: sexta, 26/02/2027', 'Pagar até: segunda, 25/01/2027']).split('\n')).toEqual([
      'Combinado: Bruno sai da Escala de 27/01/2027 a 25/02/2027.', 'Entregar o papel até: segunda, 28/12', 'Pagar até: segunda, 25/01/2027',
      'O papel para imprimir está em Pessoas › Prazos e sindicato.',
    ]);
  });

  it('o que ainda falta na rescisão sai da própria gaveta', () => {
    const g = { data: { dia: '2027-01-01' }, partes: [{ passos: [{ nome: 'Pagamento', feitoEm: HOJE }, { nome: 'Exame de saída', feitoEm: null }, { nome: 'Papéis entregues', feitoEm: null }] }] };
    const falta = oQueAindaFalta(g, HOJE);
    expect(falta).toBe(' Ainda falta: exame de saída e papéis entregues. O prazo é sexta, 01/01/2027.');
    expect(fraseDoComprovante('Igor', HOJE, HOJE, falta)).toBe('O comprovante da rescisão de Igor está guardado, com o pagamento de hoje. Ainda falta: exame de saída e papéis entregues. O prazo é sexta, 01/01/2027.');
    expect([oQueAindaFalta(null, HOJE), oQueAindaFalta({ data: null, partes: [{ passos: [{ nome: 'Exame', feitoEm: HOJE }] }] }, HOJE)]).toEqual(['', '']);
  });

  it('a recusa conta o motivo exato; o que mudou depois da mensagem manda pedir de novo', () => {
    expect(motivoDaRecusaDosPrazos({ code: 'PRAZO_MUDOU', message: 'x' })).toBe('isso mudou depois da mensagem. Nada foi gravado: me peça de novo e eu mostro como está agora');
    expect(motivoDaRecusaDosPrazos({ code: 'DIA_FORA', message: 'Este dia ainda não chegou.' })).toBe('este dia ainda não chegou');
    expect(motivoDaRecusaDosPrazos({ code: 'X', message: 'FGTS em aberto.' })).toBe('FGTS em aberto');
  });

  it('a página do PIN e o cartão de "Para você" mostram só o que a proposta guardou', () => {
    const p = pedidoDe('renovar', linhaDe(pessoa('ana'), 'exper'), pessoa('ana'), HOJE);
    expect(apresentacaoDosPrazos({ procedimento: 'prazo_decidir', parametros: p.parametros })).toEqual({
      titulo: 'Renovar a experiência de Ana?', itens: p.resumo.split('\n').slice(1), detalhe: null, valor: null, botao: 'Renovar',
    });
    expect(apresentacaoDosPrazos({ procedimento: 'pagar_conta', parametros: p.parametros })).toBeNull();
    expect(apresentacaoDosPrazos({ procedimento: 'prazo_decidir', parametros: {} })).toBeNull();
  });
});
