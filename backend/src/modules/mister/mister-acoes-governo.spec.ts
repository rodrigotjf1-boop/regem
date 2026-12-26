// O que o Mister anota das certidões, das caixas e do Diário (G3): o que a IA pode pedir, o que a mensagem mostra e a proposta guarda, e a
// frase do que ficou feito.
import { ACOES, conferirAcao } from './mister-acoes';
import {
  ACOES_DO_GOVERNO, ACOES_DO_GOVERNO_NA_CONVERSA, apresentacaoDoGoverno, conferirGoverno, DEFINICOES_DO_GOVERNO, disseODia, ehAcaoDoGoverno, esperaOMotivo, esperaOPrazo,
  fraseDaOlhada, fraseDoNaoE, motivoDaRecusaDoGoverno, ondeConferir, perguntaDoGoverno, prontaADaEmpresa, prontaANaoE, prontaAOlhada, recusadaNoGoverno, SE_NAO_CONHECE,
  sigaDoGoverno, TEXTOS_DO_GOVERNO_NO_MISTER as T, type AcaoDoGoverno, type Olhada,
} from './mister-acoes-governo';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import { HOJE, publicacaoDeTeste, uuid } from './mister-governo.teste-spec';

const erroDe = (acao: AcaoDoGoverno, en: Record<string, unknown>): string | undefined => (conferirGoverno(acao, en) as { erro?: string }).erro;
const parametrosDe = (acao: AcaoDoGoverno, en: Record<string, unknown>): unknown => (conferirGoverno(acao, en) as { parametros?: unknown }).parametros;

describe('o que o Mister pode propor', () => {
  it('seis ações de um toque, só do presidente, e nenhuma abre, responde, tira ou manda', () => {
    expect(ACOES_DO_GOVERNO).toEqual(['caixa_olhada', 'publicacao_da_empresa', 'publicacao_nao_e', 'guardar_lista_do_bc', 'guardar_certidao', 'certidao_nao_saiu']);
    for (const a of ACOES_DO_GOVERNO) {
      expect(ACOES[a]).toBe(DEFINICOES_DO_GOVERNO[a]);
      expect(ACOES[a]).toMatchObject({ id: a, nivel: 'botao', permissao: 'governo' });
      expect(`${a} ${ACOES[a].nome}`).not.toMatch(/\b(abrir|responder|tirar|enviar|mandar|pagar)\b/i);
      expect(ehAcaoDoGoverno(a)).toBe(true);
      const perfil = (nivel: string) => recusaPeloPerfil({ nivel, permissoes: ['*'], verValores: true, presa: null } as any, a);
      for (const nivel of ['gerente', 'supervisao', 'execucao']) expect(perfil(nivel)).toMatchObject({ erro: T.soPresidente, motivo: { quemPode: 'o presidente' } });
      expect(perfil('presidente')).toBeNull();
    }
    expect(ehAcaoDoGoverno('lancar_compra')).toBe(false);
    // A certidão e o "não saiu" nascem do arquivo: por escrito, a IA não tem como propor.
    expect(ACOES_DO_GOVERNO.filter((a) => !(ACOES_DO_GOVERNO_NA_CONVERSA as readonly string[]).includes(a))).toEqual(['guardar_certidao', 'certidao_nao_saiu']);
    for (const a of ['guardar_certidao', 'certidao_nao_saiu'] as const) expect(erroDe(a, { valeAte: '2027-01-01' })).toBe(T.mandeOArquivo);
  });
});

describe('a olhada que a IA pediu', () => {
  const olhou = (en: Record<string, unknown>) => erroDe('caixa_olhada', en);

  it('falta alguma coisa: a recusa diz o que perguntar, e o campo vazio é "não disse"', () => {
    const vazio = { caixaDoGoverno: '', resultadoDaOlhada: '', prazoDaMensagem: '', mensagemSemPrazo: false, quemOlhou: '' };
    expect(olhou(vazio)).toBe(T.digaACaixa);
    expect(olhou({ caixaDoGoverno: 'correios' })).toBe(T.digaACaixa);
    expect(olhou({ ...vazio, caixaDoGoverno: 'receita' })).toBe(T.pergunteOResultado);
    expect(olhou({ caixaDoGoverno: 'receita', resultadoDaOlhada: 'estranho' })).toBe(T.pergunteOResultado);
    expect(olhou({ caixaDoGoverno: 'banco_central', resultadoDaOlhada: 'abri' })).toBe(T.pergunteDoRelatorio);
  });

  it('a mensagem aberta pede o dia; só o "não dá prazo" de verdade dispensa', () => {
    const abriu = { caixaDoGoverno: 'simples', resultadoDaOlhada: 'abri' };
    expect(olhou(abriu)).toBe(T.pergunteOPrazo);
    expect(olhou({ ...abriu, mensagemSemPrazo: 'sim' })).toBe(T.pergunteOPrazo);
    expect(olhou({ ...abriu, prazoDaMensagem: '2026-02-30' })).toBe(T.diaInvalido);
    expect(olhou({ caixaDoGoverno: 'simples', resultadoDaOlhada: 'nada', prazoDaMensagem: '2027-01-08' })).toBe(T.prazoSoComAberta);
    expect(parametrosDe('caixa_olhada', { ...abriu, mensagemSemPrazo: true })).toEqual({ acao: 'caixa_olhada', caixa: 'simples', resultado: 'abri', prazo: null, quem: 'presidente' });
    expect(parametrosDe('caixa_olhada', { ...abriu, prazoDaMensagem: ' 2027-01-08 ', quemOlhou: 'contador' })).toMatchObject({ prazo: '2027-01-08', quem: 'contador' });
  });

  it('quem olhou: o contador nas três, o advogado na da Justiça, e o relatório só o presidente', () => {
    const cabe = (caixa: string, quem: string) => !olhou({ caixaDoGoverno: caixa, resultadoDaOlhada: 'nada', quemOlhou: quem });
    expect(['receita', 'simples', 'trabalho', 'justica', 'banco_central'].map((c) => [cabe(c, 'contador'), cabe(c, 'advogado')])).toEqual([
      [true, false], [true, false], [true, false], [false, true], [false, false],
    ]);
  });
});

describe('a publicação e a lista do Banco Central', () => {
  it('a publicação só pelo código da consulta, e o "não é" só com o motivo', () => {
    for (const torto of ['', 'a da Justiça', '0001234-56.2026.5.02.0001']) expect(erroDe('publicacao_da_empresa', { publicacaoDoDiario: torto })).toBe(T.digaAPublicacao);
    const p = { publicacaoDoDiario: uuid(6200) };
    expect(parametrosDe('publicacao_da_empresa', p)).toEqual({ acao: 'publicacao_da_empresa', publicacao: uuid(6200) });
    for (const motivoDoNaoE of ['', '  ', 'eh', 'x'.repeat(301)]) expect(erroDe('publicacao_nao_e', { ...p, motivoDoNaoE })).toBe(T.pecaOMotivo);
    expect(parametrosDe('publicacao_nao_e', { ...p, motivoDoNaoE: ' É de outra\ncidade ' })).toEqual({ acao: 'publicacao_nao_e', publicacao: uuid(6200), motivo: 'É de outra cidade' });
  });

  it('a lista: o nome do banco que ela não conhece, ou todas da empresa; nada disso é pergunta', () => {
    for (const en of [{}, { contasDesconhecidas: [] }, { contasDesconhecidas: ['', 'x'] }, { todasReconhecidas: 'true' }]) expect(erroDe('guardar_lista_do_bc', en)).toBe(T.digaOBanco);
    expect(parametrosDe('guardar_lista_do_bc', { todasReconhecidas: true })).toEqual({ acao: 'guardar_lista_do_bc', desconhecidas: [] });
    expect(parametrosDe('guardar_lista_do_bc', { contasDesconhecidas: ['Financeira Exemplo'] })).toEqual({ acao: 'guardar_lista_do_bc', desconhecidas: ['Financeira Exemplo'] });
  });

  it('chega pela mesma porta das outras ações do Mister', () => {
    expect(conferirAcao('caixa_olhada', { caixaDoGoverno: 'receita', resultadoDaOlhada: 'nada' })).toMatchObject({ parametros: { acao: 'caixa_olhada', caixa: 'receita' } });
    expect(conferirAcao('caixa_olhada', {})).toEqual({ erro: T.digaACaixa });
  });
});

it('a data só conta como dita quando a pessoa escreveu o dia', () => {
  const disse = (fala: string) => disseODia('2027-01-08', [fala]);
  for (const f of ['até 08/01', 'é 8/1/2027', 'dia 8', '8 de janeiro', 'prazo: 08.01', 'Até DIA 08']) expect([f, disse(f)]).toEqual([f, true]);
  for (const f of ['sexta', 'até 18/01', '08/10', 'dia 18', '28 de janeiro', 'semana que vem', '']) expect([f, disse(f)]).toEqual([f, false]);
  expect(disseODia('2026-03-02', ['2 de março'])).toBe(true);
});

// ─── O que a mensagem mostra ───

const olhada = (o: Partial<Olhada> = {}): Olhada => ({ caixa: 'receita', resultado: 'nada', prazo: null, quem: 'presidente', ...o });

describe('a proposta guarda o que a mensagem mostrou', () => {
  it('a olhada: quem, qual caixa e o que tinha', () => {
    expect(prontaAOlhada(olhada(), HOJE, false)).toEqual({
      alvo: 'caixa:receita', resumo: 'Anotar que você olhou a caixa postal da Receita.\nNão tinha nada novo.',
      parametros: {
        acao: 'caixa_olhada', caixa: 'receita', resultado: 'nada', prazo: null, quem: 'presidente',
        titulo: 'Anotar que você olhou a caixa postal da Receita', linhas: ['Não tinha nada novo.'],
      },
    });
    expect(prontaAOlhada(olhada({ caixa: 'justica', resultado: 'outro_abre', quem: 'advogado' }), HOJE, false).resumo).toBe(
      'Anotar que o advogado olhou a caixa da Justiça.\nChegou mensagem, e falta o advogado abrir.',
    );
    expect(prontaAOlhada(olhada({ caixa: 'banco_central', resultado: 'estranho' }), HOJE, false).resumo).toBe(
      'Anotar que você leu o relatório do Banco Central.\nTem conta ou dívida que a empresa não conhece.',
    );
  });

  it('o prazo sai com o dia da semana da conta, e só pede para conferir o que ela não escreveu', () => {
    const aberta = olhada({ caixa: 'trabalho', resultado: 'abri', prazo: '2027-01-08' });
    expect(prontaAOlhada(aberta, HOJE, true).parametros.linhas).toEqual(['A mensagem foi aberta, e pede resposta até sexta, 08/01/2027.', 'Abro uma tarefa com você para esse dia.']);
    expect(prontaAOlhada(aberta, HOJE, false).resumo).toContain('08/01/2027. Confira esse dia com o que está escrito nela.');
    expect(prontaAOlhada({ ...aberta, prazo: null }, HOJE, true).parametros.linhas).toEqual(['A mensagem foi aberta, e ela não dá prazo.']);
  });

  it('a publicação leva a versão que a pessoa viu; o motivo dela vai entre aspas', () => {
    const p = publicacaoDeTeste();
    expect(prontaADaEmpresa(p, HOJE).parametros).toMatchObject({ acao: 'publicacao_da_empresa', publicacao: p.id, versao: 3 });
    expect(prontaADaEmpresa(p, HOJE).resumo).toBe('Dizer que a publicação do Diário é da empresa.\nIntimação, TRT1, de segunda, 21/12.\nAbro uma tarefa com você. O advogado só recebe se você mandar.');
    expect(prontaANaoE(p, 'é de outra cidade', HOJE).resumo).toContain('Motivo: "é de outra cidade".\nNão pergunto de novo sobre este processo.');
  });

  it('faltando o dia ou o motivo, a espera diz o que falta e não inventa', () => {
    expect(esperaOPrazo('receita').parametros).toMatchObject({ resultado: 'abri', prazo: null, espera: 'prazo', linhas: ['Falta o dia até quando ela pede resposta.'] });
    const motivo = esperaOMotivo(publicacaoDeTeste(), HOJE).parametros;
    expect(motivo).toMatchObject({ espera: 'motivo', versao: 3 });
    expect(motivo).not.toHaveProperty('motivo');
  });

  it('a pergunta no fim da mensagem e o que a IA diz: nada está anotado antes do toque', () => {
    expect(perguntaDoGoverno('caixa_olhada', 'x', 10)).toBe('x\n\nAnoto assim? A pergunta vale por 10 minutos.');
    expect(perguntaDoGoverno('guardar_lista_do_bc', 'x', 4320)).toBe('x\n\nGuardo assim? A pergunta vale por 72 horas.');
    expect(sigaDoGoverno('caixa_olhada')).toContain('Nada fica anotado antes do toque: não diga que anotou.');
    expect(sigaDoGoverno('guardar_lista_do_bc')).toContain('Nada fica guardado antes do toque: não diga que guardou.');
  });

  it('em Mister › Para você, o cartão é o que ficou gravado', () => {
    const p = prontaAOlhada(olhada(), HOJE, false);
    expect(apresentacaoDoGoverno({ procedimento: 'caixa_olhada', parametros: p.parametros })).toEqual({
      titulo: 'Anotar que você olhou a caixa postal da Receita?', itens: ['Não tinha nada novo.'], detalhe: 'É só a anotação: eu não entro na caixa nem abro mensagem.', valor: null, botao: 'Anotar',
    });
    expect(apresentacaoDoGoverno({ procedimento: 'guardar_certidao', parametros: { titulo: 'x', linhas: [] } })).toMatchObject({ botao: 'Guardar', detalhe: null });
    expect(apresentacaoDoGoverno({ procedimento: 'lancar_boleto', parametros: p.parametros })).toBeNull();
    expect(apresentacaoDoGoverno({ procedimento: 'caixa_olhada' })).toBeNull();
  });
});

// ─── O que foi feito ───

describe('a frase do que ficou anotado', () => {
  const frase = (o: Partial<Olhada>, r: Partial<{ repetido: boolean; lembrete: string | null; faixa: string }> = {}, hora: string | null = null) =>
    fraseDaOlhada(olhada(o), { repetido: false, lembrete: '2027-01-01', faixa: 'Falta o contador abrir.', ...r }, HOJE, hora);
  const lembrete = ' O próximo lembrete é sexta, 01/01/2027, se ninguém olhar antes.';

  it('a hora só na mensagem sozinha; o próximo lembrete é o que o serviço calculou', () => {
    expect(frase({}, {}, '15h21')).toBe(`Anotado: olhada hoje, 15h21, nada novo.${lembrete}`);
    expect(frase({ quem: 'contador' })).toBe(`Anotado hoje: o contador olhou, nada novo.${lembrete}`);
    expect(frase({}, { lembrete: null })).toBe('Anotado: olhada hoje, nada novo.');
    expect(frase({}, { repetido: true })).toBe('Isto já estava anotado hoje.');
  });

  it('aberta, com e sem prazo: quem responde não é o Mister', () => {
    expect(frase({ resultado: 'abri', prazo: '2027-01-08' })).toBe(
      `Anotado: mensagem aberta hoje. Abri uma tarefa com você, até sexta, 08/01/2027. Quem responde é você ou quem cuida disso: eu não respondo a nenhum órgão.${lembrete}`,
    );
    expect(frase({ resultado: 'abri' }, { lembrete: null })).toBe('Anotado: mensagem aberta hoje, sem prazo.');
    expect(frase({ resultado: 'outro_abre' })).toBe('Anotado hoje: chegou mensagem na caixa postal da Receita. Falta o contador abrir.');
  });

  it('o relatório: nada desconhecido, ou o que fazer, sem alarme', () => {
    expect(frase({ caixa: 'banco_central' })).toContain('relatório lido hoje, sem nada desconhecido.');
    const estranho = frase({ caixa: 'banco_central', resultado: 'estranho' });
    expect(estranho).toContain(SE_NAO_CONHECE);
    expect(SE_NAO_CONHECE).toMatch(/^Pode ser conta aberta no nome da empresa[\s\S]*Nunca pelo telefone de uma mensagem[\s\S]*bcprotege$/);
    expect(estranho).not.toMatch(/golpe|fraude|urgente|!/i);
  });

  it('"não é": o que foi junto, do mesmo processo', () => {
    expect(fraseDoNaoE(0)).toMatch(/a pergunta volta\.$/);
    expect(fraseDoNaoE(1)).toMatch(/Foi junto 1 outra publicação do mesmo processo\.$/);
    expect(fraseDoNaoE(3)).toMatch(/Foram juntas 3 outras publicações do mesmo processo\.$/);
  });

  it('a recusa chega com o motivo exato, sem mexer nas siglas; a que mudou manda pedir de novo', () => {
    expect(motivoDaRecusaDoGoverno({ message: 'Esse dia já passou.' })).toBe('esse dia já passou');
    expect(motivoDaRecusaDoGoverno({ message: 'FGTS: escolha a loja.' })).toBe('FGTS: escolha a loja');
    expect(motivoDaRecusaDoGoverno({ code: 'MUDOU', message: 'x' })).toContain('Nada foi anotado: me peça de novo');
  });

  it('o "não" e onde conferir, por ação', () => {
    expect(ACOES_DO_GOVERNO.map(recusadaNoGoverno)).toEqual([
      ...Array(3).fill('Certo, não anotei nada.'), 'Certo, não guardei a lista.', expect.stringContaining('lá dá para corrigir cada campo'), 'Certo, não anotei nada.',
    ]);
    expect(ACOES_DO_GOVERNO.map(ondeConferir)).toEqual([
      'Vencimentos › Caixas do governo', 'Vencimentos › Diário da Justiça', 'Vencimentos › Diário da Justiça', 'Vencimentos › Caixas do governo', 'Vencimentos › Papéis e prazos',
      'Vencimentos › Papéis e prazos',
    ]);
  });
});
