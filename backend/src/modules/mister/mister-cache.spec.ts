import { RespostaDaIa } from '../ia/ia-empresa.service';
import { ACOES_DA_CONCILIACAO } from './mister-acoes-recebiveis';
import { FERRAMENTA_DA_AGENDA, REGRA_DA_AGENDA } from './mister-agenda-ferramentas';
import { ACOES_DA_FISCALIZACAO } from './mister-acoes-fiscalizacao';
import { ACOES_DO_GOVERNO_NA_CONVERSA } from './mister-acoes-governo';
import { ACOES_DOS_PRAZOS } from './mister-acoes-prazos';
import { ACOES_DA_SAUDE } from './mister-acoes-saude';
import { ACOES_DO_PACOTE } from './mister-acoes-pacote';
import { ACOES_DA_RETIRADA } from './mister-acoes-retirada';
import { ACOES_DOS_TREINOS, ACOES_SO_DO_SALAO } from './mister-acoes-salao';
import { ACOES_DOS_APLICATIVOS } from './mister-acoes-aplicativos';
import { ACOES_DA_REPUTACAO } from './mister-acoes-reputacao';
import { ACOES_DA_COZINHA } from './mister-acoes-cozinha';
import { FERRAMENTAS, INSTRUCOES_DO_MISTER, ferramentasDaConversa, instrucoesDaConversa } from './mister-agente.regras';
import { FERRAMENTAS_DAS_COMPRAS, REGRA_DAS_COMPRAS, REGRA_DO_DESTILADO } from './mister-compras-ferramentas';
import { FERRAMENTAS_DOS_CONTRATOS, REGRA_DOS_CONTRATOS } from './mister-contratos-ferramentas';
import { ACOES_DAS_CAMPANHAS, ACOES_DAS_VAGAS } from './mister-acoes-campanhas-vagas';
import { FERRAMENTAS_DAS_AUTORIZACOES, REGRA_DAS_AUTORIZACOES } from './mister-autorizacoes-ferramentas';
import { CAMPOS_DAS_CAMPANHAS, FERRAMENTAS_DAS_CAMPANHAS, REGRA_DAS_CAMPANHAS } from './mister-campanhas-ferramentas';
import { CAMPOS_DAS_VAGAS, FERRAMENTA_DAS_VAGAS, REGRA_DAS_VAGAS } from './mister-vagas-ferramentas';
import { CAMPOS_DA_COZINHA, FERRAMENTA_DA_COZINHA, REGRA_DA_COZINHA } from './mister-cozinha-ferramentas';
import { CAMPOS_DA_FISCALIZACAO, FERRAMENTA_DA_FISCALIZACAO, REGRA_DA_FISCALIZACAO } from './mister-fiscalizacao-ferramentas';
import { CAMPOS_DO_GOVERNO, FERRAMENTA_DO_GOVERNO, REGRA_DO_GOVERNO } from './mister-governo-ferramentas';
import { PortasDoLaco, cacheDeUmaHora, responderComFerramentas } from './mister-laco';
import { REGRA_DO_LEITOR } from './mister-leitor-ferramentas';
import { FERRAMENTAS_DO_LUCRO, REGRA_DO_LUCRO } from './mister-lucro-ferramentas';
import { CAMPOS_DOS_PRAZOS, FERRAMENTA_DOS_PRAZOS, REGRA_DOS_PRAZOS } from './mister-prazos-ferramentas';
import { CAMPOS_DA_RETIRADA, FERRAMENTA_DA_PREVISAO, REGRA_DA_PREVISAO } from './mister-previsao-do-caixa-ferramentas';
import { CAMPOS_DA_CONCILIACAO, FERRAMENTA_DO_BANCO, REGRA_DA_CONCILIACAO } from './mister-recebiveis-ferramentas';
import { CAMPOS_DO_SALAO, CAMPOS_DOS_TREINOS, FERRAMENTAS_DO_SALAO, FERRAMENTAS_DOS_TREINOS, REGRA_DO_SALAO, REGRA_DOS_TREINOS } from './mister-salao-ferramentas';
import { CAMPOS_DA_SAUDE, FERRAMENTAS_DA_SAUDE, REGRA_DA_SAUDE } from './mister-saude-ferramentas';
import { CAMPOS_DO_PACOTE, FERRAMENTA_DO_PACOTE, REGRA_DO_PACOTE } from './mister-pacote-ferramentas';
import { CAMPOS_DOS_APLICATIVOS, FERRAMENTA_DOS_APLICATIVOS, REGRA_DOS_APLICATIVOS } from './mister-aplicativos-ferramentas';
import { CAMPOS_DA_REPUTACAO, FERRAMENTA_DA_REPUTACAO, REGRA_DA_REPUTACAO } from './mister-reputacao-ferramentas';
import { CHAVES_DE_CADA_PECA, mexerNasChaves } from './pecas/chaves.teste-spec';
import { IDS_DAS_PECAS, PECAS } from './pecas/pecas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// H1 (estudo Hermes × Mister, 11/12/2026): as marcas de cache do pedido do Mister e o RETRATO do que vai em todo pedido.
//  • A doc da Anthropic (prompt-caching, lida 11/12/2026): até 4 marcas por pedido; a de 1 hora sempre ANTES das de 5 min
//    ("cache entries with longer TTL must appear before shorter TTLs"); a ordem do pedido é ferramentas → system → mensagens.
//  • O retrato (o `prompt_surface` do CI do Hermes): as instruções e as ferramentas vão em TODA pergunta e em toda volta —
//    crescer o texto é gasto em todo pedido. Mudou de propósito? Atualize `RETRATO` abaixo e diga no PR quanto cresceu.

const uso = { entrada: 1, saida: 1, cacheEscrita: 0, cacheLeitura: 0 };
const pede = (nome: string, id: string): RespostaDaIa => ({ texto: '', recusou: false, origem: 'empresa', uso, parou: 'tool_use', conteudo: [{ type: 'tool_use', id, name: nome, input: {} }] }) as any;
const fala = (texto: string): RespostaDaIa => ({ texto, recusou: false, origem: 'empresa', uso, parou: 'end_turn', conteudo: [{ type: 'text', text: texto }] }) as any;

function montar(roteiro: RespostaDaIa[], extra: Partial<PortasDoLaco> = {}) {
  const pedidos: any[] = [];
  const portas: PortasDoLaco = {
    modelo: 'claude-haiku-5-5',
    conversa: 'ESTA CONVERSA\n- Agora na loja: 11/12 14:03',
    pedir: async (p) => {
      pedidos.push(JSON.parse(JSON.stringify(p)));
      return roteiro.shift()!;
    },
    executar: async () => ({ ok: true, dados: { total: 1 } }),
    ...extra,
  };
  return { portas, pedidos };
}

/** As marcas do pedido NA ORDEM em que a API lê (ferramentas → system → mensagens). */
function marcasEmOrdem(p: any): Array<{ onde: string; ttl: string }> {
  const marcas: Array<{ onde: string; ttl: string }> = [];
  const ver = (onde: string, b: any) => b?.cache_control && marcas.push({ onde, ttl: b.cache_control.ttl ?? '5m' });
  (p.tools ?? []).forEach((t: any, i: number) => ver(`ferramenta ${i}`, t));
  (Array.isArray(p.system) ? p.system : []).forEach((b: any, i: number) => ver(`system ${i}`, b));
  (p.messages ?? []).forEach((m: any, i: number) => (Array.isArray(m.content) ? m.content : []).forEach((b: any, j: number) => ver(`mensagem ${i}.${j}`, b)));
  return marcas;
}

describe('as marcas de cache do pedido do Mister', () => {
  it('padrão: as instruções e a ÚLTIMA mensagem com 5 min; o bloco da conversa (muda a cada minuto) sem marca', async () => {
    const l = montar([pede('resumo_do_dia', 'a'), fala('Pronto.')]);
    await responderComFerramentas(l.portas, [{ pergunta: 'oi', resposta: 'Olá!', hora: '13:58', consultas: [] } as any], 'como está hoje?');
    const [primeiro, segundo] = l.pedidos;
    expect(marcasEmOrdem(primeiro)).toEqual([
      { onde: 'system 0', ttl: '5m' },
      { onde: 'mensagem 2.0', ttl: '5m' },
    ]);
    // A volta seguinte: a marca andou para o resultado da ferramenta (a anterior lê do cache o que gravou).
    expect(marcasEmOrdem(segundo)).toEqual([
      { onde: 'system 0', ttl: '5m' },
      { onde: 'mensagem 4.0', ttl: '5m' },
    ]);
    expect(segundo.messages[4].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'a' });
    expect(primeiro.system[1].cache_control).toBeUndefined();
  });

  it('com o cache longo: as instruções com 1 hora, antes de toda marca de 5 min; nunca mais de 4 marcas', async () => {
    const l = montar([pede('resumo_do_dia', 'a'), pede('vendas_do_periodo', 'b'), fala('Pronto.')], { cacheLongo: true });
    await responderComFerramentas(l.portas, [], 'e as vendas?');
    for (const p of l.pedidos) {
      const marcas = marcasEmOrdem(p);
      expect(marcas.length).toBeLessThanOrEqual(4);
      expect(marcas[0]).toEqual({ onde: 'system 0', ttl: '1h' });
      expect(p.system[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
      // nenhuma de 1 hora depois de uma de 5 min
      const primeira5m = marcas.findIndex((m) => m.ttl === '5m');
      expect(marcas.slice(primeira5m).every((m) => m.ttl === '5m')).toBe(true);
    }
  });

  it('o cache longo nasce desligado: só `MISTER_CACHE_1H=1` liga', () => {
    const antes = process.env.MISTER_CACHE_1H;
    try {
      delete process.env.MISTER_CACHE_1H;
      expect(cacheDeUmaHora()).toBe(false);
      for (const v of ['0', 'true', 'sim', ' 1']) {
        process.env.MISTER_CACHE_1H = v;
        expect([v, cacheDeUmaHora()]).toEqual([v, false]);
      }
      process.env.MISTER_CACHE_1H = '1';
      expect(cacheDeUmaHora()).toBe(true);
    } finally {
      if (antes === undefined) delete process.env.MISTER_CACHE_1H;
      else process.env.MISTER_CACHE_1H = antes;
    }
  });
});

/**
 * O retrato do que vai em TODO pedido do Mister (medido em 11/12/2026; de novo em 20/12/2026, com a `meus_avisos` do AG2; em 22/12/2026, com os dois preços do Regem da mig 609; em 24/12/2026, com as notas de compra pela SEFAZ, fase N3; e em 25/12/2026, com a conferência fiscal, que só vai ao modelo com `FISCAL_CONFERENCIA=1`, as três ferramentas das contas a pagar, que só vão com `CONTAS_CONFERIDAS=1`, o leitor de papéis, que só vai com `LEITOR_DE_PAPEIS=1`, e a conciliação com o banco, que só vai com `CONCILIACAO=1`; em 26/12/2026, com a agenda de impostos, que só vai com `AGENDA_OBRIGACOES=1`, e com as certidões e as caixas do governo, que só vão com `CERTIDOES_E_CAIXAS=1`; em 28/12/2026, com os dados e as câmeras da loja, que vão sempre, com os prazos das pessoas e a gorjeta do mês, que só vão com `PRAZOS_DAS_PESSOAS=1`, com as compras e os fornecedores, que só vão com `COMPRAS_PRONTAS=1`, e com a regra da bebida destilada, que vai sempre; e em 29/12/2026, com a manutenção da loja, que também vai sempre, com a segurança dos alimentos, que só vai com `SEGURANCA_DOS_ALIMENTOS=1`, e com a saúde e segurança do trabalho, que só vai com `SAUDE_E_SEGURANCA=1`; e em 30/12/2026, com a fiscalização, que só vai com `FISCALIZACAO=1`; e em 30/12/2026, com o pacote do contador, que só vai com `PACOTE_DO_CONTADOR=1`; e em 31/12/2026, com o lucro de cada prato, as taxas e as contas de consumo, que só vão com `LUCRO_DO_PRATO=1`; e em 30/12/2026, com as lojas nos aplicativos, que só vão com `LOJAS_NOS_APLICATIVOS=1`, e com o quadro das áreas da loja, que vai sempre; e em 31/12/2026, com as avaliações com resposta e quem teve problema, que só vão com `AVALIACOES_COM_RESPOSTA=1`; e em 31/12/2026, com os contratos da loja, que só vão com `CONTRATOS_DA_LOJA=1`, e com o caixa dos próximos dias, que só vai com `CAIXA_90_DIAS=1`; e em 31/12/2026, com o salão, que só vai com `REGRAS_DO_SALAO=1`, e com as aulas da equipe, que só vão com `TREINO_DA_EQUIPE=1`, e com as campanhas com teto, que só vão com `CAMPANHAS_COM_TETO=1`, e as vagas em ordem, que só vão com `VAGAS_EM_ORDEM=1`; e em 31/12/2026, com as autorizações, que só vão com `MISTER_AUTORIZACOES=1`; e em 01/01/2027, com o preparo, a câmera e a foto, a IA do dono e o entregador de fora, que só vão com a chave de cada um: `QUANTO_PREPARAR=1`, `PADRAO_POR_FOTO=1` ou `CAIXA_CONFERIDO=1`, `IA_DO_DONO=1` e `ENTREGADOR_DE_FORA=1`; e em 01/01/2027, com o que vai para o lixo, que entra com a mesma `QUANTO_PREPARAR=1`; e no mesmo dia, com o dicionário do dono, D-AG-66, e com o que os outros sistemas viram, que só vai com `SUGESTOES_DE_FORA=1`). Tolerância de 2% para baixo e para cima: um ajuste
 * pequeno passa; uma ferramenta nova ou um parágrafo novo pede atualizar o número aqui, no mesmo PR.
 */
const RETRATO = {
  letrasDasInstrucoes: 102_962,
  letrasDasFerramentas: 209_230,
  ferramentas: 110,
  ferramentasDaConversa: 60,
};

/** No servidor da loja as áreas só da nuvem não existem, com a chave ou sem ela. */
function noServidorDaLoja(confere: () => void): void {
  const modo = process.env.EDGE_MODE;
  process.env.EDGE_MODE = 'true';
  try {
    confere();
  } finally {
    if (modo === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modo;
  }
}

describe('o retrato do pedido do Mister', () => {
  it('as instruções e as ferramentas têm o tamanho do retrato (±2%) — mudou de propósito, atualize RETRATO', () => {
    const agora = {
      letrasDasInstrucoes: INSTRUCOES_DO_MISTER.length,
      letrasDasFerramentas: JSON.stringify(FERRAMENTAS).length,
      ferramentas: FERRAMENTAS.length,
      ferramentasDaConversa: ferramentasDaConversa().length,
    };
    const fora = (Object.keys(RETRATO) as Array<keyof typeof RETRATO>).filter((k) => Math.abs(agora[k] - RETRATO[k]) > RETRATO[k] * 0.02);
    // A mensagem do erro traz os números de agora, prontos para colar.
    expect({ fora, agora }).toEqual({ fora: [], agora });
  });

  it('com a conferência fiscal desligada, nada dela vai ao modelo; ligada, a consulta, as três ações e a regra', () => {
    const antes = process.env.FISCAL_CONFERENCIA;
    const DO_FISCAL = [
      'conferencia_fiscal', 'corrigir_fiscal', 'corrigir_confirmados', 'mandar_ao_contador', 'produtoFiscal', 'codigosFiscais', 'quantosConfirmados', 'assuntoAoContador',
      'textoAoContador',
    ];
    const oQueVai = () => instrucoesDaConversa() + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.FISCAL_CONFERENCIA;
      expect(DO_FISCAL.filter((n) => oQueVai().includes(n))).toEqual([]);
      const semEla = oQueVai().length;
      process.env.FISCAL_CONFERENCIA = '1';
      expect(DO_FISCAL.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(oQueVai().length).toBeGreaterThan(semEla);
    } finally {
      if (antes === undefined) delete process.env.FISCAL_CONFERENCIA;
      else process.env.FISCAL_CONFERENCIA = antes;
    }
  });

  it('com o leitor de papéis desligado, a instrução e as ferramentas são as de antes; ligado, entram a consulta, a ação e a regra', () => {
    const antes = process.env.LEITOR_DE_PAPEIS;
    const DO_LEITOR = ['ficha_do_papel', 'mexer_no_papel', 'leitor de papéis', 'paraCorrigir', 'aindaSemLer'];
    const oQueVai = () => instrucoesDaConversa() + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.LEITOR_DE_PAPEIS;
      const semEle = oQueVai();
      expect(DO_LEITOR.filter((n) => semEle.includes(n))).toEqual([]);
      process.env.LEITOR_DE_PAPEIS = '1';
      expect(['ficha_do_papel', 'mexer_no_papel', 'leitor de papéis'].filter((n) => !oQueVai().includes(n))).toEqual([]);
      // O que entra é só a regra dele e as duas ferramentas: o resto do pedido não muda uma letra.
      expect(instrucoesDaConversa().replace(REGRA_DO_LEITOR, '')).toBe(semEle.slice(0, instrucoesDaConversa().length - REGRA_DO_LEITOR.length));
      expect(ferramentasDaConversa().length).toBe(60 + 2);
    } finally {
      if (antes === undefined) delete process.env.LEITOR_DE_PAPEIS;
      else process.env.LEITOR_DE_PAPEIS = antes;
    }
  });

  it('com a conciliação desligada, nada dela vai ao modelo; ligada, a consulta, as duas ações e a regra', () => {
    const antes = process.env.CONCILIACAO;
    const DA_CONCILIACAO = [
      FERRAMENTA_DO_BANCO, ...ACOES_DA_CONCILIACAO, ...Object.keys(CAMPOS_DA_CONCILIACAO), 'assuntoDaConciliacao', 'canalDaConciliacao', JSON.stringify(REGRA_DA_CONCILIACAO).slice(1, -1),
    ];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.CONCILIACAO;
      expect(DA_CONCILIACAO.filter((n) => oQueVai().includes(n))).toEqual([]);
      process.env.CONCILIACAO = '1';
      expect(DA_CONCILIACAO.filter((n) => !oQueVai().includes(n))).toEqual([]);
    } finally {
      if (antes === undefined) delete process.env.CONCILIACAO;
      else process.env.CONCILIACAO = antes;
    }
  });

  it('com a agenda de impostos desligada, o pedido é letra por letra o de antes; ligada, entram a consulta e a regra, e só elas', () => {
    const antes = process.env.AGENDA_OBRIGACOES;
    try {
      delete process.env.AGENDA_OBRIGACOES;
      const [instrucao, ferramentas] = [instrucoesDaConversa(), ferramentasDaConversa()];
      expect([instrucao.includes(REGRA_DA_AGENDA), instrucao.includes(FERRAMENTA_DA_AGENDA), JSON.stringify(ferramentas).includes(FERRAMENTA_DA_AGENDA)]).toEqual([false, false, false]);
      process.env.AGENDA_OBRIGACOES = '1';
      expect(instrucoesDaConversa()).toContain(REGRA_DA_AGENDA);
      expect(instrucoesDaConversa().replace(REGRA_DA_AGENDA, '')).toBe(instrucao);
      expect(ferramentasDaConversa().filter((f) => f.name !== FERRAMENTA_DA_AGENDA)).toEqual(ferramentas);
      expect(ferramentasDaConversa()).toHaveLength(ferramentas.length + 1);
    } finally {
      if (antes === undefined) delete process.env.AGENDA_OBRIGACOES;
      else process.env.AGENDA_OBRIGACOES = antes;
    }
  });

  it('com os prazos das pessoas desligados, o pedido é letra por letra o de antes; ligados, entram a regra, a consulta e as sete ações', () => {
    const antes = process.env.PRAZOS_DAS_PESSOAS;
    const DOS_PRAZOS = [
      FERRAMENTA_DOS_PRAZOS, ...ACOES_DOS_PRAZOS, ...Object.keys(CAMPOS_DOS_PRAZOS), 'assuntoDoPrazo', 'Prazos e sindicato', JSON.stringify(REGRA_DOS_PRAZOS).slice(1, -1),
    ];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.PRAZOS_DAS_PESSOAS;
      expect(DOS_PRAZOS.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.PRAZOS_DAS_PESSOAS = '1';
      expect(DOS_PRAZOS.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(instrucoesDaConversa().replace(REGRA_DOS_PRAZOS, '')).toBe(sem.regras);
      const semOsPrazos = ferramentasDaConversa()
        .filter((f) => f.name !== FERRAMENTA_DOS_PRAZOS)
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of Object.keys(CAMPOS_DOS_PRAZOS)) delete outros[k];
          const enumDeAntes = acao.enum.filter((a: any) => !(ACOES_DOS_PRAZOS as readonly string[]).includes(a));
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: enumDeAntes }, ...outros } } };
        });
      expect(semOsPrazos).toEqual(sem.ferramentas);
    } finally {
      if (antes === undefined) delete process.env.PRAZOS_DAS_PESSOAS;
      else process.env.PRAZOS_DAS_PESSOAS = antes;
    }
  });

  it('com a saúde e segurança desligada, o pedido é letra por letra o de antes; ligada, entram a regra, as duas ferramentas e as três ações', () => {
    const antes = process.env.SAUDE_E_SEGURANCA;
    const DA_SAUDE = [
      ...FERRAMENTAS_DA_SAUDE, ...ACOES_DA_SAUDE, ...Object.keys(CAMPOS_DA_SAUDE).map((k) => `"${k}":`), 'assuntoDaSaude', 'examesDeQuem', JSON.stringify(REGRA_DA_SAUDE).slice(1, -1),
    ];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.SAUDE_E_SEGURANCA;
      expect(DA_SAUDE.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.SAUDE_E_SEGURANCA = '1';
      expect(DA_SAUDE.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(instrucoesDaConversa().replace(REGRA_DA_SAUDE, '')).toBe(sem.regras);
      const semASaude = ferramentasDaConversa()
        .filter((f) => !(FERRAMENTAS_DA_SAUDE as readonly string[]).includes(f.name))
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of Object.keys(CAMPOS_DA_SAUDE)) delete outros[k];
          const enumDeAntes = acao.enum.filter((a: any) => !(ACOES_DA_SAUDE as readonly string[]).includes(a));
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: enumDeAntes }, ...outros } } };
        });
      expect(semASaude).toEqual(sem.ferramentas);
      // No servidor da loja a área não existe, com a chave ou sem ela.
      const modo = process.env.EDGE_MODE;
      process.env.EDGE_MODE = 'true';
      try {
        expect(DA_SAUDE.filter((n) => oQueVai().includes(n))).toEqual([]);
      } finally {
        if (modo === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = modo;
      }
    } finally {
      if (antes === undefined) delete process.env.SAUDE_E_SEGURANCA;
      else process.env.SAUDE_E_SEGURANCA = antes;
    }
  });

  it('com o lucro de cada prato desligado, o pedido é letra por letra o de antes; ligado, entram a regra e as duas ferramentas, sem ação nova', () => {
    const antes = process.env.LUCRO_DO_PRATO;
    const DO_LUCRO = [...FERRAMENTAS_DO_LUCRO, 'assuntoDoLucro', 'descontoEmPct', JSON.stringify(REGRA_DO_LUCRO).slice(1, -1)];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.LUCRO_DO_PRATO;
      expect(DO_LUCRO.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.LUCRO_DO_PRATO = '1';
      expect(DO_LUCRO.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(instrucoesDaConversa().replace(REGRA_DO_LUCRO, '')).toBe(sem.regras);
      expect(ferramentasDaConversa().filter((f) => !(FERRAMENTAS_DO_LUCRO as readonly string[]).includes(f.name))).toEqual(sem.ferramentas);
      // No servidor da loja a peça não existe, com a chave ou sem ela.
      const modo = process.env.EDGE_MODE;
      process.env.EDGE_MODE = 'true';
      try {
        expect(DO_LUCRO.filter((n) => oQueVai().includes(n))).toEqual([]);
      } finally {
        if (modo === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = modo;
      }
    } finally {
      if (antes === undefined) delete process.env.LUCRO_DO_PRATO;
      else process.env.LUCRO_DO_PRATO = antes;
    }
  });

  it('com o pacote do contador desligado, o pedido é letra por letra o de antes; ligado, entram a regra, a consulta e as seis ações', () => {
    const antes = process.env.PACOTE_DO_CONTADOR;
    const DO_PACOTE = [
      FERRAMENTA_DO_PACOTE, ...ACOES_DO_PACOTE, ...Object.keys(CAMPOS_DO_PACOTE), 'mesDoPacote', 'parteDoPacote', 'Pacote do contador', JSON.stringify(REGRA_DO_PACOTE).slice(1, -1),
    ];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.PACOTE_DO_CONTADOR;
      expect(DO_PACOTE.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.PACOTE_DO_CONTADOR = '1';
      expect(DO_PACOTE.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(instrucoesDaConversa().replace(REGRA_DO_PACOTE, '')).toBe(sem.regras);
      const semOPacote = ferramentasDaConversa()
        .filter((f) => f.name !== FERRAMENTA_DO_PACOTE)
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of Object.keys(CAMPOS_DO_PACOTE)) delete outros[k];
          const enumDeAntes = acao.enum.filter((a: any) => !(ACOES_DO_PACOTE as readonly string[]).includes(a));
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: enumDeAntes }, ...outros } } };
        });
      expect(semOPacote).toEqual(sem.ferramentas);
      // No servidor da loja a peça não existe, com a chave ou sem ela.
      const modo = process.env.EDGE_MODE;
      process.env.EDGE_MODE = 'true';
      try {
        expect(DO_PACOTE.filter((n) => oQueVai().includes(n))).toEqual([]);
      } finally {
        if (modo === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = modo;
      }
    } finally {
      if (antes === undefined) delete process.env.PACOTE_DO_CONTADOR;
      else process.env.PACOTE_DO_CONTADOR = antes;
    }
  });

  it('com as lojas nos aplicativos desligadas, o pedido é letra por letra o de antes; ligadas, entram a regra, a consulta e as três ações', () => {
    const antes = process.env.LOJAS_NOS_APLICATIVOS;
    const DELAS = [FERRAMENTA_DOS_APLICATIVOS, ...ACOES_DOS_APLICATIVOS, ...Object.keys(CAMPOS_DOS_APLICATIVOS), 'assuntoDosAplicativos', 'pedidoCancelado', JSON.stringify(REGRA_DOS_APLICATIVOS).slice(1, -1)];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.LOJAS_NOS_APLICATIVOS;
      expect(DELAS.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.LOJAS_NOS_APLICATIVOS = '1';
      expect(DELAS.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(instrucoesDaConversa().replace(REGRA_DOS_APLICATIVOS, '')).toBe(sem.regras);
      const semElas = ferramentasDaConversa()
        .filter((f) => f.name !== FERRAMENTA_DOS_APLICATIVOS)
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of Object.keys(CAMPOS_DOS_APLICATIVOS)) delete outros[k];
          const enumDeAntes = acao.enum.filter((a: any) => !(ACOES_DOS_APLICATIVOS as readonly string[]).includes(a));
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: enumDeAntes }, ...outros } } };
        });
      expect(semElas).toEqual(sem.ferramentas);
      // No servidor da loja a peça não existe, com a chave ou sem ela.
      const modo = process.env.EDGE_MODE;
      process.env.EDGE_MODE = 'true';
      try {
        expect(DELAS.filter((n) => oQueVai().includes(n))).toEqual([]);
      } finally {
        if (modo === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = modo;
      }
    } finally {
      if (antes === undefined) delete process.env.LOJAS_NOS_APLICATIVOS;
      else process.env.LOJAS_NOS_APLICATIVOS = antes;
    }
  });

  it('com as avaliações com resposta desligadas, o pedido é letra por letra o de antes; ligadas, entram a regra, a consulta e as quatro ações', () => {
    const antes = process.env.AVALIACOES_COM_RESPOSTA;
    const DELAS = [FERRAMENTA_DA_REPUTACAO, ...ACOES_DA_REPUTACAO, ...Object.keys(CAMPOS_DA_REPUTACAO), 'assuntoDosClientes', 'qualDeles', 'mesDoRegistro', JSON.stringify(REGRA_DA_REPUTACAO).slice(1, -1)];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.AVALIACOES_COM_RESPOSTA;
      expect(DELAS.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.AVALIACOES_COM_RESPOSTA = '1';
      expect(DELAS.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(instrucoesDaConversa().replace(REGRA_DA_REPUTACAO, '')).toBe(sem.regras);
      const semElas = ferramentasDaConversa()
        .filter((f) => f.name !== FERRAMENTA_DA_REPUTACAO)
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of Object.keys(CAMPOS_DA_REPUTACAO)) delete outros[k];
          const enumDeAntes = acao.enum.filter((a: any) => !(ACOES_DA_REPUTACAO as readonly string[]).includes(a));
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: enumDeAntes }, ...outros } } };
        });
      expect(semElas).toEqual(sem.ferramentas);
      // No servidor da loja a peça não existe, com a chave ou sem ela.
      const modo = process.env.EDGE_MODE;
      process.env.EDGE_MODE = 'true';
      try {
        expect(DELAS.filter((n) => oQueVai().includes(n))).toEqual([]);
      } finally {
        if (modo === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = modo;
      }
    } finally {
      if (antes === undefined) delete process.env.AVALIACOES_COM_RESPOSTA;
      else process.env.AVALIACOES_COM_RESPOSTA = antes;
    }
  });

  it('com a fiscalização desligada, o pedido é letra por letra o de antes; ligada, entram a regra, a consulta e as seis ações', () => {
    const antes = process.env.FISCALIZACAO;
    const DO_FISCAL = [
      FERRAMENTA_DA_FISCALIZACAO, ...ACOES_DA_FISCALIZACAO, ...Object.keys(CAMPOS_DA_FISCALIZACAO).map((k) => `"${k}":`), 'assuntoDoFiscal', 'qualPapelDoFiscal',
      JSON.stringify(REGRA_DA_FISCALIZACAO).slice(1, -1),
    ];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.FISCALIZACAO;
      expect(DO_FISCAL.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.FISCALIZACAO = '1';
      expect(DO_FISCAL.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(instrucoesDaConversa().replace(REGRA_DA_FISCALIZACAO, '')).toBe(sem.regras);
      const semOFiscal = ferramentasDaConversa()
        .filter((f) => f.name !== FERRAMENTA_DA_FISCALIZACAO)
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of Object.keys(CAMPOS_DA_FISCALIZACAO)) delete outros[k];
          const enumDeAntes = acao.enum.filter((a: any) => !(ACOES_DA_FISCALIZACAO as readonly string[]).includes(a));
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: enumDeAntes }, ...outros } } };
        });
      expect(semOFiscal).toEqual(sem.ferramentas);
      // No servidor da loja a área não existe, com a chave ou sem ela.
      const modo = process.env.EDGE_MODE;
      process.env.EDGE_MODE = 'true';
      try {
        expect(DO_FISCAL.filter((n) => oQueVai().includes(n))).toEqual([]);
      } finally {
        if (modo === undefined) delete process.env.EDGE_MODE;
        else process.env.EDGE_MODE = modo;
      }
    } finally {
      if (antes === undefined) delete process.env.FISCALIZACAO;
      else process.env.FISCALIZACAO = antes;
    }
  });

  it('com os contratos da loja desligados, o pedido é letra por letra o de antes; ligados, entram a regra, a consulta e o recado (CX5)', () => {
    const antes = process.env.CONTRATOS_DA_LOJA;
    const DOS_CONTRATOS = [...FERRAMENTAS_DOS_CONTRATOS, 'qualContrato', 'qualRecado', 'Vencimentos › Contratos', JSON.stringify(REGRA_DOS_CONTRATOS).slice(1, -1)];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.CONTRATOS_DA_LOJA;
      expect(DOS_CONTRATOS.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.CONTRATOS_DA_LOJA = '1';
      expect(DOS_CONTRATOS.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(instrucoesDaConversa().replace(REGRA_DOS_CONTRATOS, '')).toBe(sem.regras);
      expect(ferramentasDaConversa().filter((f) => !(FERRAMENTAS_DOS_CONTRATOS as readonly string[]).includes(f.name))).toEqual(sem.ferramentas);
      noServidorDaLoja(() => expect(DOS_CONTRATOS.filter((n) => oQueVai().includes(n))).toEqual([]));
    } finally {
      if (antes === undefined) delete process.env.CONTRATOS_DA_LOJA;
      else process.env.CONTRATOS_DA_LOJA = antes;
    }
  });

  it('com o caixa dos próximos dias desligado, o pedido é letra por letra o de antes; ligado, entram a regra, a consulta e a anotação da retirada (CX5)', () => {
    const antes = process.env.CAIXA_90_DIAS;
    const DO_CAIXA = [FERRAMENTA_DA_PREVISAO, ...ACOES_DA_RETIRADA, ...Object.keys(CAMPOS_DA_RETIRADA), 'assuntoDoCaixa', JSON.stringify(REGRA_DA_PREVISAO).slice(1, -1)];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.CAIXA_90_DIAS;
      expect(DO_CAIXA.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.CAIXA_90_DIAS = '1';
      expect(DO_CAIXA.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(instrucoesDaConversa().replace(REGRA_DA_PREVISAO, '')).toBe(sem.regras);
      const semOCaixa = ferramentasDaConversa()
        .filter((f) => f.name !== FERRAMENTA_DA_PREVISAO)
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of Object.keys(CAMPOS_DA_RETIRADA)) delete outros[k];
          const enumDeAntes = acao.enum.filter((a: any) => !(ACOES_DA_RETIRADA as readonly string[]).includes(a));
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: enumDeAntes }, ...outros } } };
        });
      expect(semOCaixa).toEqual(sem.ferramentas);
      noServidorDaLoja(() => expect(DO_CAIXA.filter((n) => oQueVai().includes(n))).toEqual([]));
    } finally {
      if (antes === undefined) delete process.env.CAIXA_90_DIAS;
      else process.env.CAIXA_90_DIAS = antes;
    }
  });

  it.each([
    {
      chave: 'CAMPANHAS_COM_TETO', nome: 'as campanhas com teto', regra: REGRA_DAS_CAMPANHAS, consultas: FERRAMENTAS_DAS_CAMPANHAS as readonly string[],
      acoes: ACOES_DAS_CAMPANHAS as readonly string[], campos: Object.keys(CAMPOS_DAS_CAMPANHAS), soDelas: ['sobreCampanhas', 'qualCampanha', 'Marketing › Propostas'],
    },
    {
      chave: 'VAGAS_EM_ORDEM', nome: 'as vagas em ordem', regra: REGRA_DAS_VAGAS, consultas: [FERRAMENTA_DAS_VAGAS] as readonly string[],
      acoes: ACOES_DAS_VAGAS as readonly string[], campos: Object.keys(CAMPOS_DAS_VAGAS), soDelas: ['qualVaga', 'qualFicha', 'Vagas abertas'],
    },
    {
      chave: 'MISTER_AUTORIZACOES', nome: 'as autorizações', regra: REGRA_DAS_AUTORIZACOES, consultas: FERRAMENTAS_DAS_AUTORIZACOES as readonly string[], acoes: [] as readonly string[], campos: [] as string[],
      soDelas: ['sobreAutorizacoes', 'atoDaAutorizacao', 'qualAutorizacao', 'qualUso', 'porqueNao', 'Mister › Autorizações'],
    },
  ])('com $nome desligadas, o pedido é letra por letra o de antes; ligadas, entram a regra, as consultas e as ações (CV5 e SQ3)', (x) => {
    const antes = process.env[x.chave];
    const DELAS = [...x.consultas, ...x.acoes, ...x.campos, ...x.soDelas, JSON.stringify(x.regra).slice(1, -1)];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env[x.chave];
      expect(DELAS.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env[x.chave] = '1';
      expect(DELAS.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(instrucoesDaConversa().replace(x.regra, '')).toBe(sem.regras);
      const semElas = ferramentasDaConversa()
        .filter((f) => !x.consultas.includes(f.name))
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of x.campos) delete outros[k];
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: acao.enum.filter((a: string) => !x.acoes.includes(a)) }, ...outros } } };
        });
      expect(semElas).toEqual(sem.ferramentas);
      noServidorDaLoja(() => expect(DELAS.filter((n) => oQueVai().includes(n))).toEqual([]));
    } finally {
      if (antes === undefined) delete process.env[x.chave];
      else process.env[x.chave] = antes;
    }
  });

  // As conversas da AG13: cada peça tem a chave dela (a da câmera e da foto, duas), e ligar uma não traz nada da outra. O preparo e o lixo entram juntos.
  it.each(IDS_DAS_PECAS)('com a peça "%s" desligada, o pedido é letra por letra o de antes; ligada, entram as regras, a consulta e as ações dela (AG13)', (id) => {
    const devolver = mexerNasChaves('');
    const pecas = IDS_DAS_PECAS.filter((x) => CHAVES_DE_CADA_PECA[x].some((k) => CHAVES_DE_CADA_PECA[id].includes(k))).map((x) => PECAS[x]);
    const TUDO = { tudo: true, presidente: true };
    const nomes: string[] = pecas.map((p) => p.definicao({}, TUDO).name);
    const acoes = pecas.flatMap((p) => Object.keys(p.acoes));
    const campos = pecas.flatMap((p) => Object.keys(p.campos(TUDO)));
    const regras = pecas.flatMap((p) => p.regras);
    const DELA = [...nomes, ...acoes, ...campos.map((k) => `"${k}":`), ...regras.map((r) => JSON.stringify(r.texto).slice(1, -1))];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      expect(DELA.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      mexerNasChaves('1', CHAVES_DE_CADA_PECA[id]);
      expect(DELA.filter((n) => !oQueVai().includes(n))).toEqual([]);
      expect(regras.reduce((t, r) => t.replace(r.texto, ''), instrucoesDaConversa())).toBe(sem.regras);
      const semEla = ferramentasDaConversa()
        .filter((f) => !nomes.includes(f.name))
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of campos) delete outros[k];
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: acao.enum.filter((a: string) => !acoes.includes(a)) }, ...outros } } };
        });
      expect(semEla).toEqual(sem.ferramentas);
      noServidorDaLoja(() => expect(DELA.filter((n) => oQueVai().includes(n))).toEqual([]));
    } finally {
      devolver();
    }
  });

  // O salão e as aulas têm cada um a sua chave: ligar uma não traz nada da outra.
  it.each([
    ['o salão', 'REGRAS_DO_SALAO', REGRA_DO_SALAO, FERRAMENTAS_DO_SALAO, ACOES_SO_DO_SALAO, Object.keys(CAMPOS_DO_SALAO)],
    ['os treinos', 'TREINO_DA_EQUIPE', REGRA_DOS_TREINOS, FERRAMENTAS_DOS_TREINOS, ACOES_DOS_TREINOS, Object.keys(CAMPOS_DOS_TREINOS)],
  ] as [string, 'REGRAS_DO_SALAO' | 'TREINO_DA_EQUIPE', string, readonly string[], readonly string[], string[]][])(
    'com %s desligado, o pedido é letra por letra o de antes; ligado, entram a regra, as ferramentas e as ações (ST5)',
    (_nome, chave, regra, ferramentas, acoes, campos) => {
      const antes = [process.env.REGRAS_DO_SALAO, process.env.TREINO_DA_EQUIPE] as const;
      const SO_DESTA = [...ferramentas, ...acoes, ...campos.map((k) => `"${k}":`), JSON.stringify(regra).slice(1, -1)];
      const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
      try {
        delete process.env.REGRAS_DO_SALAO;
        delete process.env.TREINO_DA_EQUIPE;
        expect([...SO_DESTA, 'salao', 'aula_'].filter((n) => oQueVai().includes(n))).toEqual([]);
        const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
        process.env[chave] = '1';
        expect(SO_DESTA.filter((n) => !oQueVai().includes(n))).toEqual([]);
        expect(instrucoesDaConversa().replace(regra, '')).toBe(sem.regras);
        const semEla = ferramentasDaConversa()
          .filter((f) => !ferramentas.includes(f.name))
          .map((f) => {
            if (f.name !== 'propor_acao') return f;
            const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
            for (const k of campos) delete outros[k];
            return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: acao.enum.filter((a: string) => !acoes.includes(a)) }, ...outros } } };
          });
        expect(semEla).toEqual(sem.ferramentas);
        noServidorDaLoja(() => expect(SO_DESTA.filter((n) => oQueVai().includes(n))).toEqual([]));
      } finally {
        for (const [i, k] of (['REGRAS_DO_SALAO', 'TREINO_DA_EQUIPE'] as const).entries())
          if (antes[i] === undefined) delete process.env[k];
          else process.env[k] = antes[i];
      }
    },
  );

  it('com as certidões e as caixas do governo desligadas, o pedido é letra por letra o de antes; ligadas, entram a regra, a consulta e as quatro ações', () => {
    const antes = process.env.CERTIDOES_E_CAIXAS;
    const DO_GOVERNO = [
      FERRAMENTA_DO_GOVERNO, ...ACOES_DO_GOVERNO_NA_CONVERSA, ...Object.keys(CAMPOS_DO_GOVERNO), 'assuntoDoGoverno', 'certidaoDoGoverno', JSON.stringify(REGRA_DO_GOVERNO).slice(1, -1),
    ];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.CERTIDOES_E_CAIXAS;
      expect(DO_GOVERNO.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.CERTIDOES_E_CAIXAS = '1';
      expect(DO_GOVERNO.filter((n) => !oQueVai().includes(n))).toEqual([]);
      // A certidão e o "não saiu" nascem do arquivo que a pessoa manda: a IA nem sabe que essas duas ações existem.
      expect(['guardar_certidao', 'certidao_nao_saiu'].filter((n) => oQueVai().includes(n))).toEqual([]);
      // Tirando a regra, a consulta e o que a `propor_acao` ganhou, o que vai é o de antes, letra por letra.
      expect(instrucoesDaConversa().replace(REGRA_DO_GOVERNO, '')).toBe(sem.regras);
      const semOGoverno = ferramentasDaConversa()
        .filter((f) => f.name !== FERRAMENTA_DO_GOVERNO)
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of Object.keys(CAMPOS_DO_GOVERNO)) delete outros[k];
          const enumDeAntes = acao.enum.filter((a: any) => !(ACOES_DO_GOVERNO_NA_CONVERSA as readonly string[]).includes(a));
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: enumDeAntes }, ...outros } } };
        });
      expect(semOGoverno).toEqual(sem.ferramentas);
    } finally {
      if (antes === undefined) delete process.env.CERTIDOES_E_CAIXAS;
      else process.env.CERTIDOES_E_CAIXAS = antes;
    }
  });

  it('com as compras desligadas, o pedido é letra por letra o de antes; ligadas, entram a regra e as duas ferramentas; a da bebida destilada vai sempre', () => {
    const antes = process.env.COMPRAS_PRONTAS;
    const dasCompras = (nome: string) => (FERRAMENTAS_DAS_COMPRAS as readonly string[]).includes(nome);
    try {
      delete process.env.COMPRAS_PRONTAS;
      const [instrucao, ferramentas] = [instrucoesDaConversa(), ferramentasDaConversa()];
      expect(instrucao).toContain(REGRA_DO_DESTILADO);
      expect([...FERRAMENTAS_DAS_COMPRAS, REGRA_DAS_COMPRAS].filter((n) => (instrucao + JSON.stringify(ferramentas)).includes(n))).toEqual([]);
      process.env.COMPRAS_PRONTAS = '1';
      expect(instrucoesDaConversa()).toContain(REGRA_DAS_COMPRAS);
      expect(instrucoesDaConversa().replace(REGRA_DAS_COMPRAS, '')).toBe(instrucao);
      expect(ferramentasDaConversa().filter((f) => !dasCompras(f.name))).toEqual(ferramentas);
      expect(ferramentasDaConversa().filter((f) => dasCompras(f.name)).map((f) => f.name)).toEqual([...FERRAMENTAS_DAS_COMPRAS]);
    } finally {
      if (antes === undefined) delete process.env.COMPRAS_PRONTAS;
      else process.env.COMPRAS_PRONTAS = antes;
    }
  });

  it('com a segurança dos alimentos desligada, o pedido é letra por letra o de antes; ligada, entram a regra, a consulta e as seis ações', () => {
    const antes = process.env.SEGURANCA_DOS_ALIMENTOS;
    const DA_COZINHA = [
      FERRAMENTA_DA_COZINHA, ...ACOES_DA_COZINHA, ...Object.keys(CAMPOS_DA_COZINHA), 'assuntoDaCozinha', 'mesDaPlanilha', JSON.stringify(REGRA_DA_COZINHA).slice(1, -1),
    ];
    const oQueVai = () => JSON.stringify(instrucoesDaConversa()) + JSON.stringify(ferramentasDaConversa());
    try {
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      expect(DA_COZINHA.filter((n) => oQueVai().includes(n))).toEqual([]);
      const sem = { regras: instrucoesDaConversa(), ferramentas: ferramentasDaConversa() };
      process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      expect(DA_COZINHA.filter((n) => !oQueVai().includes(n))).toEqual([]);
      // Tirando a regra, a consulta e o que a `propor_acao` ganhou, o que vai é o de antes, letra por letra.
      expect(instrucoesDaConversa().replace(REGRA_DA_COZINHA, '')).toBe(sem.regras);
      const semACozinha = ferramentasDaConversa()
        .filter((f) => f.name !== FERRAMENTA_DA_COZINHA)
        .map((f) => {
          if (f.name !== 'propor_acao') return f;
          const { acao, ...outros } = f.input_schema.properties as Record<string, any>;
          for (const k of Object.keys(CAMPOS_DA_COZINHA)) delete outros[k];
          const enumDeAntes = acao.enum.filter((a: any) => !(ACOES_DA_COZINHA as readonly string[]).includes(a));
          return { ...f, input_schema: { ...f.input_schema, properties: { acao: { ...acao, enum: enumDeAntes }, ...outros } } };
        });
      expect(JSON.stringify(semACozinha)).toBe(JSON.stringify(sem.ferramentas));
      // No plano ela não entra: cada uma tem a mensagem e os botões dela.
      const plano = JSON.stringify(ferramentasDaConversa().find((f) => f.name === 'propor_plano'));
      expect([...ACOES_DA_COZINHA, ...Object.keys(CAMPOS_DA_COZINHA)].filter((n) => plano.includes(n))).toEqual([]);
    } finally {
      if (antes === undefined) delete process.env.SEGURANCA_DOS_ALIMENTOS;
      else process.env.SEGURANCA_DOS_ALIMENTOS = antes;
    }
  });
});
