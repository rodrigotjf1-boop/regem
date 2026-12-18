import {
  ATRASO_MAXIMO_DO_RELATORIO_MIN,
  FICHAS_NO_RESUMO_MAX,
  LIMITE_DO_BOLETIM_NO_WHATSAPP,
  PADRAO_DO_RELATORIO,
  conferirRelatorios,
  janelaDasFichas,
  linhaDaFicha,
  perguntaDoRelatorio,
  primeiroNomeEInicial,
  regraDoRelatorioQueVale,
  relatorioDevido,
  saudacao,
  textoDasFichasNovas,
  textoDoBoletim,
  vagaDaFicha,
} from './mister-relatorios.regras';
import { parametrosDoResumo } from './mister-modelos';
import { agoraNaOperacao } from './mister-relatorios.service';

// Os relatórios do Mister (mig 420): quando cada um vence, o que a tela pode mandar e a pergunta que o agente recebe.

const dia = (hora: string, diaSemana = 6, d = '2026-11-14') => ({ dia: d, hora, diaSemana });
const ligado = (hora: string, diaSemana: number | null = null) => ({ ligado: true, hora, diaSemana });

describe('quando o relatório vence', () => {
  it('desligado nunca vence; o padrão nasce desligado', () => {
    expect(PADRAO_DO_RELATORIO.resumo_dia.ligado).toBe(false);
    expect(PADRAO_DO_RELATORIO.resumo_semana.ligado).toBe(false);
    expect(relatorioDevido('resumo_dia', { ...ligado('23:30'), ligado: false }, dia('23:35'))).toBeNull();
  });

  it('o resumo do dia: do horário até 3 horas depois, também depois da meia-noite', () => {
    expect(relatorioDevido('resumo_dia', ligado('23:30'), dia('23:29'))).toBeNull();
    expect(relatorioDevido('resumo_dia', ligado('23:30'), dia('23:30'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14' });
    // 02:29 do dia 15: o horário foi ontem às 23:30 (179 min) — o resumo é do dia 14.
    expect(relatorioDevido('resumo_dia', ligado('23:30'), dia('02:29', 7, '2026-11-15'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14' });
    expect(ATRASO_MAXIMO_DO_RELATORIO_MIN).toBe(180);
    expect(relatorioDevido('resumo_dia', ligado('23:30'), dia('02:30', 7, '2026-11-15'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14' });
    expect(relatorioDevido('resumo_dia', ligado('23:30'), dia('02:31', 7, '2026-11-15'))).toBeNull();
    // Antes do horário no mesmo dia (09:00 com o resumo às 23:30): 14 h 30 depois do de ontem — não vence.
    expect(relatorioDevido('resumo_dia', ligado('23:30'), dia('09:00'))).toBeNull();
  });

  it('o resumo marcado antes das 6 h é da noite que passou', () => {
    expect(relatorioDevido('resumo_dia', ligado('02:00'), dia('02:10', 7, '2026-11-15'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14' });
    expect(relatorioDevido('resumo_dia', ligado('05:59'), dia('06:30', 7, '2026-11-15'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14' });
    expect(relatorioDevido('resumo_dia', ligado('06:00'), dia('06:30', 7, '2026-11-15'))).toEqual({ referencia: '2026-11-15', ate: '2026-11-15' });
  });

  it('o resumo da semana: só no dia escolhido, os 7 dias até a véspera', () => {
    // Segunda, 16/11, às 09:05: a semana passada inteira, de segunda 09/11 a domingo 15/11.
    expect(relatorioDevido('resumo_semana', ligado('09:00', 1), dia('09:05', 1, '2026-11-16'))).toEqual({ referencia: '2026-11-09', ate: '2026-11-15' });
    expect(relatorioDevido('resumo_semana', ligado('09:00', 1), dia('09:05', 2, '2026-11-17'))).toBeNull();
    expect(relatorioDevido('resumo_semana', ligado('09:00', 1), dia('08:59', 1, '2026-11-16'))).toBeNull();
    // Domingo às 23:00, conferido na segunda 00:30: o dia do envio foi o domingo.
    expect(relatorioDevido('resumo_semana', ligado('23:00', 7), dia('00:30', 1, '2026-11-16'))).toEqual({ referencia: '2026-11-08', ate: '2026-11-14' });
    expect(relatorioDevido('resumo_semana', ligado('23:00', 7), dia('00:30', 2, '2026-11-17'))).toBeNull();
  });

  it('o relógio da operação: o dia, a hora e o dia da semana de São Paulo', () => {
    // 12:05 UTC de segunda 16/11 = 09:05 em São Paulo.
    expect(agoraNaOperacao(new Date('2026-11-16T12:05:00Z'))).toEqual({ dia: '2026-11-16', hora: '09:05', diaSemana: 1 });
    // 02:30 UTC de segunda = 23:30 de domingo 15/11 em São Paulo.
    expect(agoraNaOperacao(new Date('2026-11-16T02:30:00Z'))).toEqual({ dia: '2026-11-15', hora: '23:30', diaSemana: 7 });
  });
});

describe('o que a tela pode mandar', () => {
  it('cada relatório inteiro e certo', () => {
    expect(conferirRelatorios({ relatorios: [{ tipo: 'resumo_dia', ligado: true, hora: '22:00' }] })).toEqual([{ tipo: 'resumo_dia', regra: { ligado: true, hora: '22:00', diaSemana: null } }]);
    expect(conferirRelatorios({ relatorios: [{ tipo: 'resumo_semana', ligado: false, hora: '09:00', diaSemana: 7 }] })).toEqual([
      { tipo: 'resumo_semana', regra: { ligado: false, hora: '09:00', diaSemana: 7 } },
    ]);
    // O dia da semana no resumo do dia é ignorado.
    expect(conferirRelatorios({ relatorios: [{ tipo: 'resumo_dia', ligado: true, hora: '22:00', diaSemana: 3 }] })).toEqual([{ tipo: 'resumo_dia', regra: { ligado: true, hora: '22:00', diaSemana: null } }]);
  });

  it('as recusas: liga/desliga só booleano (V15), horário e dia certos, nada repetido ou desconhecido', () => {
    expect(conferirRelatorios({ relatorios: [{ tipo: 'resumo_dia', ligado: 'true', hora: '22:00' }] })).toEqual({ erro: 'Resumo do dia: diga se fica ligado ou desligado.' });
    expect(conferirRelatorios({ relatorios: [{ tipo: 'resumo_dia', ligado: true, hora: '24:00' }] })).toEqual({ erro: 'Resumo do dia: escolha o horário.' });
    expect(conferirRelatorios({ relatorios: [{ tipo: 'resumo_dia', ligado: true, hora: '9:00' }] })).toEqual({ erro: 'Resumo do dia: escolha o horário.' });
    expect(conferirRelatorios({ relatorios: [{ tipo: 'resumo_semana', ligado: true, hora: '09:00' }] })).toEqual({ erro: 'Resumo da semana: escolha o dia da semana.' });
    expect(conferirRelatorios({ relatorios: [{ tipo: 'resumo_semana', ligado: true, hora: '09:00', diaSemana: 8 }] })).toEqual({ erro: 'Resumo da semana: escolha o dia da semana.' });
    expect(conferirRelatorios({ relatorios: [{ tipo: 'resumo_mes', ligado: true, hora: '09:00' }] })).toEqual({ erro: 'Relatório desconhecido.' });
    expect(
      conferirRelatorios({
        relatorios: [
          { tipo: 'resumo_dia', ligado: true, hora: '22:00' },
          { tipo: 'resumo_dia', ligado: false, hora: '22:00' },
        ],
      }),
    ).toEqual({ erro: 'Relatório repetido.' });
    expect(conferirRelatorios({ relatorios: [] })).toEqual({ erro: 'Nada para salvar.' });
    expect(conferirRelatorios(null)).toEqual({ erro: 'Nada para salvar.' });
  });

  it('a regra que vale: a salva, com o padrão no campo que faltar ou vier torto', () => {
    expect(regraDoRelatorioQueVale('resumo_dia', null)).toEqual({ ligado: false, hora: '23:30', diaSemana: null });
    expect(regraDoRelatorioQueVale('resumo_semana', { ligado: true, hora: 'xx', diaSemana: 9 })).toEqual({ ligado: true, hora: '09:00', diaSemana: 1 });
    expect(regraDoRelatorioQueVale('resumo_semana', { ligado: true, hora: '18:00', diaSemana: 5 })).toEqual({ ligado: true, hora: '18:00', diaSemana: 5 });
  });
});

describe('a pergunta que o agente recebe', () => {
  it('o período por extenso e o começo fixo da mensagem, como no protótipo', () => {
    const d = perguntaDoRelatorio('resumo_dia', { referencia: '2026-11-12', ate: '2026-11-12' });
    expect(d).toContain('resumo do dia 12/11 (2026-11-12)');
    expect(d).toContain('Comece com "*Resumo de quinta, 12/11*"');
    expect(d).toContain('Sem pergunta no fim');
    const s = perguntaDoRelatorio('resumo_semana', { referencia: '2026-11-09', ate: '2026-11-15' });
    expect(s).toContain('de 2026-11-09 até 2026-11-15');
    expect(s).toContain('Comece com "*Resumo da semana, 09/11 a 15/11*"');
    expect(s).toContain('comparados com os 7 dias anteriores');
  });
});

describe('o resumo das fichas novas (F4c das vagas)', () => {
  const ficha = (o: Record<string, unknown> = {}) => ({
    nome: 'Bruno Silva Santos', funcoes: ['Chapeiro(a)'], tipoVaga: 'fixa', escala: '12x36' as string | null, comeca: 'imediato', loja: 'Burger da Praça', ...o,
  });

  it('vence todo dia no horário marcado, até 3 horas depois, com o horário na janela; nasce desligado às 09:00', () => {
    expect(PADRAO_DO_RELATORIO.fichas_novas).toEqual({ ligado: false, hora: '09:00', diaSemana: null });
    expect(relatorioDevido('fichas_novas', ligado('09:00'), dia('08:59'))).toBeNull();
    expect(relatorioDevido('fichas_novas', ligado('09:00'), dia('09:00'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14', hora: '09:00' });
    expect(relatorioDevido('fichas_novas', ligado('09:00'), dia('12:00'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14', hora: '09:00' });
    expect(relatorioDevido('fichas_novas', ligado('09:00'), dia('12:01'))).toBeNull();
    // marcado às 23:30, enviado à 00:40: o dia do envio é o do horário (ontem), sem a "virada da noite" do resumo do dia
    expect(relatorioDevido('fichas_novas', ligado('23:30'), dia('00:40', 7, '2026-11-15'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14', hora: '23:30' });
    expect(relatorioDevido('fichas_novas', { ...ligado('09:00'), ligado: false }, dia('09:05'))).toBeNull();
  });

  it('a janela: da véspera no horário até o dia no horário; sem o horário, nada', () => {
    expect(janelaDasFichas({ referencia: '2026-11-14', ate: '2026-11-14', hora: '09:00' })).toEqual({ desde: '2026-11-13 09:00:00', ate: '2026-11-14 09:00:00' });
    expect(janelaDasFichas({ referencia: '2026-11-01', ate: '2026-11-01', hora: '23:30' })).toEqual({ desde: '2026-10-31 23:30:00', ate: '2026-11-01 23:30:00' });
    expect(janelaDasFichas({ referencia: '2026-11-14', ate: '2026-11-14' })).toBeNull();
    expect(janelaDasFichas({ referencia: 'x', ate: 'x', hora: '09:00' })).toBeNull();
  });

  it('a tela pode ligar o das fichas com o horário; a regra salva vale', () => {
    expect(conferirRelatorios({ relatorios: [{ tipo: 'fichas_novas', ligado: true, hora: '08:30' }] })).toEqual([
      { tipo: 'fichas_novas', regra: { ligado: true, hora: '08:30', diaSemana: null } },
    ]);
    expect(conferirRelatorios({ relatorios: [{ tipo: 'fichas_novas', ligado: 'sim', hora: '08:30' }] })).toEqual({ erro: 'Fichas novas de candidatos: diga se fica ligado ou desligado.' });
    expect(regraDoRelatorioQueVale('fichas_novas', { ligado: true, hora: '07:15', diaSemana: 3 })).toEqual({ ligado: true, hora: '07:15', diaSemana: null });
  });

  it('o nome vai com a inicial; a vaga e a linha como no protótipo — sem telefone nem endereço', () => {
    expect(primeiroNomeEInicial('Bruno Silva Santos')).toBe('Bruno S.');
    expect(primeiroNomeEInicial('  larissa   maria ')).toBe('larissa M.');
    expect(primeiroNomeEInicial('Kauã')).toBe('Kauã');
    expect(primeiroNomeEInicial('')).toBe('Sem nome');
    expect(vagaDaFicha({ tipoVaga: 'horista', escala: null })).toBe('horista');
    expect(vagaDaFicha({ tipoVaga: 'fixa', escala: 'tanto' })).toBe('12x36 ou 5x2');
    expect(vagaDaFicha({ tipoVaga: 'tanto', escala: '5x2' })).toBe('5x2 ou horista');
    expect(vagaDaFicha({ tipoVaga: 'fixa', escala: null })).toBe('fixa');
    expect(linhaDaFicha(ficha(), false)).toBe('• Bruno S. — Chapeiro(a) · 12x36 · começa já');
    expect(linhaDaFicha(ficha({ funcoes: [], comeca: '15d' }), true)).toBe('• Bruno S. — função não marcada · 12x36 · Burger da Praça');
    // CI-14: a distância da casa não entra no resumo — nem quando a ficha antiga ainda a tem guardada.
    expect(linhaDaFicha(ficha({ distanciaKm: 12 }) as any, false)).not.toContain('km');
  });

  it('a mensagem: saudação pelo horário, quantas, de qual loja, as linhas e o endereço; mais de uma loja, a loja em cada linha', () => {
    expect([saudacao('09:00'), saudacao('11:59'), saudacao('12:00'), saudacao('18:00'), saudacao('xx')]).toEqual(['Bom dia', 'Bom dia', 'Boa tarde', 'Boa noite', 'Bom dia']);
    const uma = textoDasFichasNovas({ nome: 'Ana Paula', hora: '09:00', fichas: [ficha()], total: 1, link: 'https://app.dmsregem.com/candidatos' });
    expect(uma).toBe(
      'Bom dia, Ana! Chegou *1 ficha nova* na Página de vagas da Burger da Praça desde ontem às 9h:\n\n• Bruno S. — Chapeiro(a) · 12x36 · começa já\n\nVer as fichas: https://app.dmsregem.com/candidatos',
    );
    const duas = textoDasFichasNovas({ nome: 'Ana', hora: '19:30', fichas: [ficha(), ficha({ nome: 'Larissa Moura', loja: 'Loja Centro' })], total: 2, link: 'L' });
    expect(duas).toContain('Boa noite, Ana! Chegaram *2 fichas novas* nas Páginas de vagas das suas lojas desde ontem às 19h30:');
    expect(duas).toContain('• Larissa M. — Chapeiro(a) · 12x36 · começa já · Loja Centro');
  });

  it('acima do teto, as primeiras e "e mais N"', () => {
    const muitas = Array.from({ length: FICHAS_NO_RESUMO_MAX }, (_, i) => ficha({ nome: `Pessoa ${i} Teste` }));
    const t = textoDasFichasNovas({ nome: 'Ana', hora: '09:00', fichas: muitas, total: FICHAS_NO_RESUMO_MAX + 4, link: 'L' });
    expect(t.split('\n').filter((l) => l.startsWith('• Pessoa')).length).toBe(FICHAS_NO_RESUMO_MAX);
    expect(t).toContain('• e mais 4 fichas');
    expect(t).toContain(`Chegaram *${FICHAS_NO_RESUMO_MAX + 4} fichas novas*`);
  });

  it('o convite fora das 24 horas diz que é o resumo das fichas, com o dia', () => {
    expect(parametrosDoResumo('fichas_novas', { referencia: '2026-11-16', ate: '2026-11-16', hora: '09:00' }, 'Burger')).toEqual([
      'resumo das fichas novas de candidatos de 16/11',
      'Burger',
    ]);
  });
});

describe('o boletim do ramo (fase N2)', () => {
  const noticia = (id: string, titulo: string, extra: Record<string, unknown> = {}) => ({
    id,
    titulo,
    link: `https://fonte.teste/${id}`,
    categoria: 'impostos',
    categoriaNome: 'Impostos e fiscal',
    publicadoEm: '2026-11-20T14:05:00.000Z',
    emDiscussao: false,
    aviso: null as string | null,
    credito: 'Fonte: Receita Federal (gov.br, CC BY-ND 3.0)',
    ...extra,
  });
  const indicadores = [
    { id: 'ipca_fora_do_domicilio', nome: 'IPCA da alimentação fora de casa', valor: 0.36, unidade: '% no mês', referencia: '2026-10', acumulado12Meses: 5.68, mudou: false, credito: 'Fonte: IBGE' },
    { id: 'ipca_geral', nome: 'IPCA (inflação geral)', valor: 0.14, unidade: '% no mês', referencia: '2026-10', acumulado12Meses: 4.63, mudou: false, credito: 'Fonte: IBGE' },
    { id: 'selic', nome: 'Selic (meta)', valor: 13.75, unidade: '% ao ano', referencia: '2026-11-22', acumulado12Meses: null, mudou: false, credito: 'Fonte: Banco Central do Brasil' },
  ];
  const LINK = 'https://app.teste/noticias-do-ramo';
  const boletim = (o: Record<string, unknown> = {}) => ({ dia: '2026-11-22', mensagem: null, indicadores, destaques: [], novidades: [], mais: [], ...o }) as any;

  it('nasce desligado, às 08:30, sem o convite pago e sem a IA', () => {
    expect(PADRAO_DO_RELATORIO.boletim_ramo).toEqual({ ligado: false, hora: '08:30', diaSemana: null, convidarFora: false });
    expect(regraDoRelatorioQueVale('boletim_ramo', null).convidarFora).toBe(false);
    expect(regraDoRelatorioQueVale('boletim_ramo', { ligado: true, hora: '09:00', convidarFora: true })).toEqual({ ligado: true, hora: '09:00', diaSemana: null, convidarFora: true });
    // A coluna nova não muda os outros relatórios.
    expect(regraDoRelatorioQueVale('resumo_dia', { ligado: true, hora: '22:00', convidarFora: true })).toEqual({ ligado: true, hora: '22:00', diaSemana: null });
  });

  it('vence todo dia, do horário até 3 horas depois, com o boletim do dia do envio', () => {
    const regra = { ligado: true, hora: '08:30', diaSemana: null };
    expect(relatorioDevido('boletim_ramo', regra, dia('08:29'))).toBeNull();
    expect(relatorioDevido('boletim_ramo', regra, dia('08:30'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14' });
    expect(relatorioDevido('boletim_ramo', regra, dia('11:30'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14' });
    expect(relatorioDevido('boletim_ramo', regra, dia('11:31'))).toBeNull();
    expect(relatorioDevido('boletim_ramo', { ...regra, hora: '23:30' }, dia('00:40', 7, '2026-11-15'))).toEqual({ referencia: '2026-11-14', ate: '2026-11-14' });
  });

  it('o que a tela manda: antes das 08:15 não há boletim; o convite só booleano; ausente fica de fora para manter o salvo', () => {
    expect(conferirRelatorios({ relatorios: [{ tipo: 'boletim_ramo', ligado: true, hora: '08:14' }] })).toEqual({ erro: expect.stringContaining('08:15') });
    expect(conferirRelatorios({ relatorios: [{ tipo: 'boletim_ramo', ligado: true, hora: '08:15', convidarFora: 'sim' }] })).toEqual({ erro: expect.stringContaining('convite') });
    expect(conferirRelatorios({ relatorios: [{ tipo: 'boletim_ramo', ligado: true, hora: '08:15' }] })).toEqual([{ tipo: 'boletim_ramo', regra: { ligado: true, hora: '08:15', diaSemana: null } }]);
    expect(conferirRelatorios({ relatorios: [{ tipo: 'boletim_ramo', ligado: true, hora: '08:15', convidarFora: true }] })).toEqual([{ tipo: 'boletim_ramo', regra: { ligado: true, hora: '08:15', diaSemana: null, convidarFora: true } }]);
    expect(conferirRelatorios({ relatorios: [{ tipo: 'fichas_novas', ligado: true, hora: '07:00', convidarFora: true }] })).toEqual([{ tipo: 'fichas_novas', regra: { ligado: true, hora: '07:00', diaSemana: null } }]);
  });

  it('o convite diz que é o boletim do dia', () => {
    expect(parametrosDoResumo('boletim_ramo', { referencia: '2026-11-23', ate: '2026-11-23' }, 'Burger')).toEqual(['boletim do ramo de 23/11', 'Burger']);
  });

  it('dia sem destaque nem novidade: nada sai, mesmo com notícia na lista', () => {
    expect(textoDoBoletim(boletim({ mais: [noticia('9', 'Só na lista')] }), LINK)).toBeNull();
  });

  it('a mensagem: indicadores, até 3 destaques e 2 novidades, o título igual, o aviso, o crédito, o link e quantas ficaram', () => {
    const t = textoDoBoletim(
      boletim({
        destaques: [
          noticia('1', 'Receita amplia o Piloto da CBS'),
          noticia('2', 'Receita orienta contadores'),
          noticia('3', 'Durigan defende novo imposto no Senado', { aviso: 'Em discussão no Congresso: ainda não é lei.', emDiscussao: true, credito: 'Agência Senado' }),
          noticia('4', 'Quarto destaque fica para a tela'),
        ],
        novidades: [
          noticia('5', 'Mel com pimenta entre as tendências', { credito: 'Fonte: Mercado&Consumo' }),
          noticia('6', 'iFood lança armários inteligentes', { credito: 'Fonte: Mercado&Consumo' }),
          noticia('7', 'Terceira novidade fica para a tela'),
        ],
        mais: [noticia('8', 'Na lista')],
      }),
      LINK,
    ) as string;
    expect(t.startsWith('*Boletim do ramo · dom, 22/11*\n\nIPCA fora de casa: *0,36%* no mês (out/26, IBGE)\nSelic: *13,75%* ao ano (Banco Central do Brasil)')).toBe(true);
    expect(t).not.toContain('inflação geral');
    expect(t).toContain('*1.* Receita amplia o Piloto da CBS\nFonte: Receita Federal (gov.br, CC BY-ND 3.0)\nhttps://fonte.teste/1');
    expect(t).toContain('*3.* Durigan defende novo imposto no Senado\n_Em discussão no Congresso: ainda não é lei._\nAgência Senado\nhttps://fonte.teste/3');
    expect(t).toContain('*Novidades e tendências*\nMel com pimenta entre as tendências\nFonte: Mercado&Consumo\nhttps://fonte.teste/5');
    expect(t).toContain('iFood lança armários inteligentes');
    expect(t).not.toContain('Quarto destaque');
    expect(t).not.toContain('Terceira novidade');
    expect(t.endsWith(`Mais 3 notícias no Regem:\n${LINK}`)).toBe(true);
    expect(t.match(/Novidades e tendências/g)).toHaveLength(1);
  });

  it('só com novidade também sai; sem o que sobrar, o fim leva só o link', () => {
    const t = textoDoBoletim(boletim({ novidades: [noticia('5', 'Mel com pimenta')] }), LINK) as string;
    expect(t).toContain('*Novidades e tendências*');
    expect(t.endsWith(`Ver no Regem:\n${LINK}`)).toBe(true);
  });

  it('a mensagem nunca passa do limite do WhatsApp: o que não cabe fica na conta do "Mais"', () => {
    const longa = (id: string) => noticia(id, 'T'.repeat(500), { link: `https://fonte.teste/${'x'.repeat(1400)}${id}` });
    const t = textoDoBoletim(boletim({ destaques: [longa('1'), longa('2'), longa('3')], novidades: [longa('4'), longa('5')] }), LINK) as string;
    expect(t.length).toBeLessThanOrEqual(LIMITE_DO_BOLETIM_NO_WHATSAPP);
    expect(t).toMatch(/Mais 4 notícias no Regem:/); // cada uma tem quase 2 mil letras: só a primeira coube
  });
});
