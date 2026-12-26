import {
  AvisoLido,
  CartaoParaVoce,
  FAZ_PELOS_AVISOS,
  FAZ_PELOS_RELATORIOS,
  OBRIGATORIOS_DAS_CONTAS,
  OBRIGATORIOS_NA_TELA,
  OBRIGATORIO_DAS_NOTAS,
  OBRIGATORIO_DA_CONCILIACAO,
  OBRIGATORIO_DA_AGENDA,
  areaDaProposta,
  contaDoMes,
  contar,
  filtrar,
  oQueSegurou,
  ordenar,
  partesDoTexto,
  segurouPara,
  situacaoDaProposta,
  situacaoDoAviso,
  textoDaSemana,
  textoDoFimDoSilencio,
} from './mister-para-voce';
import { TIPOS_DE_AVISO } from './mister-avisos.regras';
import { AVISOS_OBRIGATORIOS, ehAvisoObrigatorio } from './mister-travas';
import { FURAM_O_SILENCIO } from './mister-silencio';

const agora = new Date('2026-12-21T12:00:00Z');
const amanha = '2026-12-22T11:30:00Z';
const aviso = (p: Partial<AvisoLido> = {}): AvisoLido => ({ id: 'a1', tipo: 'validade_pendente', aberto: true, ciente: false, chegou: true, segurou: null, respondeuSeFezFalta: false, ...p });
const ordem = (p: any) => ({ escopo: 'caso', alvo: 'a1', ate: null, motivo: 'nao_mande', ...p }) as any;
const cartao = (p: Partial<CartaoParaVoce>): CartaoParaVoce =>
  ({ id: 'aviso:1', fonte: 'aviso', situacao: 'espera', tipo: 'x', area: 'Estoque', unidadeId: null, loja: null, obrigatorio: false, titulo: 'T', porque: null, desde: '2026-12-20T10:00:00Z', ate: null, semResposta: null, nota: null, botoes: [], podeCiente: false, podeAgoraNao: false, podeCalar: false, podeRefazer: false, perguntaSeFezFalta: false, ...p }) as CartaoParaVoce;

describe('a situação do aviso para a pessoa', () => {
  it('aberto espera por ela, também o que o teto ou o silêncio segurou', () => {
    expect(situacaoDoAviso(aviso(), [], agora)).toBe('espera');
    expect(situacaoDoAviso(aviso({ chegou: false, segurou: 'teto' }), [], agora)).toBe('espera');
    expect(situacaoDoAviso(aviso({ chegou: false, segurou: 'silencio' }), [], agora)).toBe('espera');
  });

  it('"Ciente" e "agora não" com hora vão para "Em andamento"; "não falar mais deste caso", para "Sem resposta"', () => {
    expect(situacaoDoAviso(aviso({ ciente: true }), [], agora)).toBe('andamento');
    expect(situacaoDoAviso(aviso(), [ordem({ motivo: 'agora_nao', ate: amanha })], agora)).toBe('andamento');
    expect(situacaoDoAviso(aviso(), [ordem({ motivo: 'agora_nao' })], agora)).toBe('vencida');
  });

  it('o que ela calou fica "Só aqui", e a ordem vencida devolve o aviso à espera', () => {
    expect(situacaoDoAviso(aviso(), [ordem({})], agora)).toBe('guardado');
    expect(situacaoDoAviso(aviso(), [ordem({ escopo: 'area', alvo: 'Estoque' })], agora)).toBe('guardado');
    expect(situacaoDoAviso(aviso(), [ordem({ escopo: 'tipo', alvo: 'validade_pendente', ate: agora.toISOString() })], agora)).toBe('espera');
  });

  it('o obrigatório nunca sai da espera por ordem de calar', () => {
    for (const tipo of AVISOS_OBRIGATORIOS)
      expect([tipo, situacaoDoAviso(aviso({ tipo }), [ordem({}), ordem({ motivo: 'agora_nao' }), ordem({ escopo: 'tipo', alvo: tipo })], agora)]).toEqual([tipo, 'espera']);
  });

  it('o resolvido só aparece para quem não soube, até ela dizer se fez falta', () => {
    const r = { aberto: false };
    expect(situacaoDoAviso(aviso(r), [], agora)).toBeNull();
    expect(situacaoDoAviso(aviso({ ...r, chegou: false, segurou: 'calado' }), [], agora)).toBe('guardado');
    expect(situacaoDoAviso(aviso({ ...r, chegou: false, segurou: 'calado', respondeuSeFezFalta: true }), [], agora)).toBeNull();
    expect(situacaoDoAviso(aviso({ ...r, chegou: false }), [], agora)).toBeNull();
  });

  it('lê do diário o que segurou', () => {
    expect(oQueSegurou({ barrou: 'teto_hora' })).toBe('teto');
    expect(oQueSegurou({ barrou: 'pausa' })).toBe('pausa');
    expect(oQueSegurou({ barrou: 'pausa', regra: 'silencio' })).toBe('silencio');
    expect(oQueSegurou({ barrou: 'pausa', regra: 'calado' })).toBe('calado');
    expect(oQueSegurou({ barrou: null })).toBeNull();
    expect(oQueSegurou(null)).toBeNull();
  });

  it('o Mister parado se distingue da pausa que a pessoa fez pela trilha do aviso — a dela, a última, sem contar a do "resolveu"', () => {
    const trilha = [
      { colaboradorId: 'ana', fase: 'abriu', motivo: 'segurado_pelo_teto' },
      { colaboradorId: 'ana', fase: 'escalou', motivo: 'mister_parado' },
      { colaboradorId: 'ana', fase: 'resolveu', motivo: 'enviado' },
      { colaboradorId: 'bia', fase: 'abriu', motivo: 'pausou' },
    ];
    expect(segurouPara({ barrou: 'pausa', entregas: trilha }, 'ana')).toBe('parado');
    expect(segurouPara({ barrou: 'pausa', entregas: trilha }, 'bia')).toBe('pausa');
    expect(segurouPara({ barrou: 'pausa', regra: 'silencio', entregas: trilha }, 'ana')).toBe('silencio');
    expect(segurouPara({ barrou: null, entregas: trilha }, 'ana')).toBeNull();
    // Aberto e não lido, ele espera por ela na tela.
    expect(situacaoDoAviso(aviso({ chegou: false, segurou: 'parado' }), [], agora)).toBe('espera');
  });
});

describe('a situação da autorização', () => {
  const antes = new Date('2026-12-21T11:00:00Z');
  const depois = new Date('2026-12-21T13:00:00Z');
  it.each([
    ['proposta', depois, 'espera'],
    ['proposta', antes, 'vencida'],
    ['autorizada', antes, 'andamento'],
    ['executando', antes, 'andamento'],
    ['feita', antes, 'feita'],
    ['nao_deu', antes, 'feita'],
    ['vencida', antes, 'vencida'],
    ['recusada', depois, null],
  ] as const)('%s', (situacao, venceEm, esperado) => {
    expect(situacaoDaProposta({ situacao, venceEm }, agora)).toBe(esperado);
  });
  it('a área sai do procedimento, da ação do pedido ou do aviso', () => {
    expect(areaDaProposta('pagar_conta', {})).toBe('Financeiro');
    expect(areaDaProposta('pedir_presidente', { acao: 'mudar_preco' })).toBe('Vendas e cardápio');
    expect(areaDaProposta('qualquer', null)).toBeNull();
  });
});

describe('o que se lê no cartão', () => {
  it('a primeira linha vira o título, sem o asterisco nem a figurinha', () => {
    expect(partesDoTexto('⚠️ *Boleto vence amanhã*\nR$ 320,00 da Distribuidora')).toEqual({ titulo: 'Boleto vence amanhã', porque: 'R$ 320,00 da Distribuidora' });
    expect(partesDoTexto('"Coca" acabou')).toEqual({ titulo: '"Coca" acabou', porque: null });
  });
  it('a linha comprida é cortada na primeira frase, e nada se perde', () => {
    const t = `${'Vou mudar o preço do lanche de hoje. '.repeat(6)}fim`;
    const r = partesDoTexto(t);
    expect(r.titulo).toBe('Vou mudar o preço do lanche de hoje.');
    expect(`${r.titulo} ${r.porque}`).toBe(t);
  });

  it('o prazo mais curto vem primeiro; sem prazo, o obrigatório e depois o mais novo', () => {
    const l = ordenar([
      cartao({ id: 'novo', desde: '2026-12-21T10:00:00Z' }),
      cartao({ id: 'velho' }),
      cartao({ id: 'obrigatorio', obrigatorio: true }),
      cartao({ id: 'dia', ate: '2026-12-21' }),
      cartao({ id: 'hora', ate: '2026-12-21T15:00:00Z' }),
    ]);
    expect(l.map((x) => x.id)).toEqual(['hora', 'dia', 'obrigatorio', 'novo', 'velho']);
  });

  it('filtra por área e pelo texto, sem ligar para acento, e as contagens não mudam com a busca', () => {
    const l = [cartao({ id: '1', titulo: 'Pão de hambúrguer' }), cartao({ id: '2', area: 'Compras', titulo: 'Guaraná' }), cartao({ id: '3', situacao: 'feita' })];
    expect(filtrar(l, { situacao: 'espera', busca: 'hamburguer' }).map((x) => x.id)).toEqual(['1']);
    expect(filtrar(l, { situacao: 'espera', area: 'Compras' }).map((x) => x.id)).toEqual(['2']);
    expect(contar(l)).toEqual({ espera: 2, andamento: 0, feita: 1, guardado: 0, vencida: 0 });
  });
});

describe('"o que o Mister faz por você"', () => {
  it('só liga e desliga aviso que existe e não é obrigatório', () => {
    for (const f of FAZ_PELOS_AVISOS) {
      expect([f.tipo, TIPOS_DE_AVISO.some((t) => t.tipo === f.tipo)]).toEqual([f.tipo, true]);
      expect([f.tipo, ehAvisoObrigatorio(f.tipo)]).toEqual([f.tipo, false]);
    }
    expect(FAZ_PELOS_RELATORIOS.map((r) => r.tipo)).toEqual(['resumo_dia', 'resumo_semana']);
  });
  it('a lista dos obrigatórios tem a mesma conta do código, e os que furam o silêncio também', () => {
    // O da nota de compra (N3), os das contas a pagar (C3), o da conciliação (CN5) e o da agenda de impostos (O3) entram na lista da tela só
    // com a chave de cada um ligada: aqui, contados juntos.
    const todos = [...OBRIGATORIOS_NA_TELA, OBRIGATORIO_DAS_NOTAS, ...OBRIGATORIOS_DAS_CONTAS, OBRIGATORIO_DA_CONCILIACAO, OBRIGATORIO_DA_AGENDA];
    expect(todos).toHaveLength(AVISOS_OBRIGATORIOS.length);
    expect(todos.filter((o) => o.aQualquerHora)).toHaveLength(FURAM_O_SILENCIO.length);
  });
  it('a conta do mês diz o zero e o um', () => {
    expect(contaDoMes(0, 0)).toBe('Neste mês: nenhum aviso.');
    expect(contaDoMes(1, 1)).toBe('Neste mês: 1 aviso, já resolvido.');
    expect(contaDoMes(6, 1)).toBe('Neste mês: 6 avisos, 1 já resolvido.');
    expect(contaDoMes(6, 6)).toBe('Neste mês: 6 avisos, todos resolvidos.');
  });
});

describe('as mensagens do que ficou guardado', () => {
  const q = { das: '22:00', as: '07:00' };
  const item = (texto: string, obrigatorio = false, hora = '23:10') => ({ texto, obrigatorio, hora });

  it('no fim do silêncio: uma mensagem, o obrigatório inteiro primeiro, e nada quando não há nada', () => {
    expect(textoDoFimDoSilencio([], [], q, 'E')).toBeNull();
    expect(textoDoFimDoSilencio([item('A impressora parou'), item('O certificado vence amanhã.\nRenove.', true, '01:00')], [item('Pedido parado há 30 min')], q, 'E')).toBe(
      [
        'Guardei no seu horário de ficar quieto (das 22:00 às 07:00):',
        'O certificado vence amanhã.\nRenove.\n(desde 01:00)',
        '• A impressora parou (desde 23:10, continua aberto)\n• Pedido parado há 30 min (às 23:10)',
        'Para responder: E',
      ].join('\n\n'),
    );
  });
  it('corta a lista comprida e diz quantos ficaram', () => {
    const t = textoDoFimDoSilencio(Array.from({ length: 11 }, (_, i) => item(`Aviso ${i + 1}`)), [], q, 'E')!;
    expect(t.match(/• Aviso/g)).toHaveLength(8);
    expect(t).toContain('• e mais 3');
  });

  it('na semana: a conta por área, da maior para a menor, e a pergunta', () => {
    expect(textoDaSemana([], [], 'E')).toBeNull();
    expect(textoDaSemana([{ area: 'Marketing', titulo: 'M' }, { area: 'Estoque', titulo: 'E1' }, { area: 'Estoque', titulo: 'E2' }, { area: null, titulo: 'X' }], [], 'E')).toBe(
      ['Nesta semana deixei 4 coisas só na tela: 2 de estoque, 1 de marketing e 1 de outros assuntos.', '• M\n• E1\n• E2\n• e mais 1', 'Alguma fez falta?'].join('\n\n'),
    );
  });
  it('sem nada guardado, o lembrete da área parada vai sem a pergunta', () => {
    expect(textoDaSemana([], ['Estoque', 'Marketing'], 'E')).toBe('Como você pediu, não mando nada de Estoque e Marketing. Para eu voltar a mandar: E');
  });
});
