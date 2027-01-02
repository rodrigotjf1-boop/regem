import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { soDaTela } from './avisos-na-tela.service';
import { AVISOS_DE_SEGURANCA, TIPOS_DE_AVISO, situacaoDaEnxurrada } from './mister-avisos.regras';
import { MODELO_DO_AVISO, MODELO_DO_OBRIGATORIO, parametro, toqueNoModelo } from './mister-modelos';
import { MisterTravasService } from './mister-travas.service';
import {
  AVISOS_OBRIGATORIOS,
  DIARIO_GUARDA_DIAS,
  PRIMEIRAS_DO_ASSUNTO,
  TETO_POR_DIA,
  TETO_POR_HORA,
  TEXTOS_DAS_TRAVAS,
  VAGAS_DOS_OUTROS,
  ehAvisoObrigatorio,
  tetoQueBarra,
  veNaTela,
} from './mister-travas';

// As travas da conversa do Mister (AG2, passo 1). Puro: a conta do teto, a lista dos obrigatórios, os textos e o "sem o banco, a
// mensagem sai". O caminho com o Postgres (a corrida, o diário, o PARAR AVISOS) está em `mister-pg.teste-spec.ts`.

describe('Mister — o teto contra enxurrada', () => {
  it('12 por hora e 40 em 24 horas: a 12ª e a 40ª saem, a seguinte não; a hora é dita antes do dia', () => {
    expect([TETO_POR_HORA, TETO_POR_DIA]).toEqual([12, 40]);
    expect(tetoQueBarra({ naHora: 0, noDia: 0, doAssunto: 0 })).toBeNull();
    expect(tetoQueBarra({ naHora: 11, noDia: 39, doAssunto: 0 })).toBeNull();
    expect(tetoQueBarra({ naHora: 12, noDia: 12, doAssunto: 0 })).toBe('teto_hora');
    expect(tetoQueBarra({ naHora: 3, noDia: 40, doAssunto: 0 })).toBe('teto_dia');
    expect(tetoQueBarra({ naHora: 12, noDia: 40, doAssunto: 0 })).toBe('teto_hora');
  });

  it('um assunto só não gasta o teto dos outros: até a 3ª usa o teto inteiro; a 4ª do mesmo assunto para em 9 na hora e 30 no dia', () => {
    expect([PRIMEIRAS_DO_ASSUNTO, VAGAS_DOS_OUTROS]).toEqual([3, { hora: 3, dia: 10 }]);
    // A 3ª do assunto (2 já saíram) ainda usa o teto inteiro; a 4ª, não.
    expect([2, 3].map((doAssunto) => tetoQueBarra({ naHora: 9, noDia: 9, doAssunto }))).toEqual([null, 'teto_hora']);
    expect([2, 3].map((doAssunto) => tetoQueBarra({ naHora: 0, noDia: 30, doAssunto }))).toEqual([null, 'teto_dia']);
    // Uma antes do limite do repetido, ele ainda sai.
    expect(tetoQueBarra({ naHora: 8, noDia: 29, doAssunto: 29 })).toBeNull();
  });

  it('sem a tabela, ou com o banco recusando a conta, a mensagem SAI — a trava nunca é o motivo de um aviso não chegar', async () => {
    const pedido = { tenantId: 't', colaboradorId: 'c', origem: 'aviso' as const, assunto: 'impressora' };
    for (const erro of [Object.assign(new Error('relation "mister_diario" does not exist'), { code: '42P01' }), new Error('o banco caiu')]) {
      const db = { transaction: async () => Promise.reject(erro), execute: async () => Promise.reject(erro) } as any;
      const travas = new MisterTravasService(db, {} as any);
      const log = jest.spyOn((travas as any).logger, 'error').mockImplementation(() => undefined);
      jest.spyOn((travas as any).logger, 'warn').mockImplementation(() => undefined);
      await expect(travas.pedirVez(pedido)).resolves.toEqual({ pode: true });
      await expect(travas.anotarPausa(pedido)).resolves.toBeUndefined();
      await expect(travas.limpar()).resolves.toBe(0);
      // A tabela que ainda não entrou é esperada; o banco recusando, não — fica no log.
      expect(log).toHaveBeenCalledTimes((erro as any).code === '42P01' ? 0 : 1);
    }
  });
});

describe('Mister — os avisos obrigatórios', () => {
  it('a lista é curta e fixa, e cada item é um tipo de aviso que existe', () => {
    expect([...AVISOS_OBRIGATORIOS].sort()).toEqual([
      'acesso_encerrado',
      'certificado',
      'chave_ia',
      // Conciliação (CN-11): o repasse retido.
      'conciliacao_retido',
      // Contas a pagar (CB-10 e CB-7): o último dia seguro antes do corte, e a conta de um fornecedor que mudou no cadastro.
      'conta_aviso_de_corte',
      'conta_fornecedor_mudou',
      // Notas de compra (NS-7): o último dia seguro para responder à SEFAZ; depois de respondida, não volta.
      'nota_compra_dia_seguro',
      // Agenda de impostos (AO-9): o último dia seguro do que se paga e tem multa.
      'obrigacao_dia_seguro',
      'pin_de_aprovacao',
      'servidor_sem_sinal',
      'telefone_ligado',
      // Vencimentos V1 (VD-4): o último dia seguro de licença, taxa e segurança contra incêndio.
      'vencimento_da_lei',
    ]);
    const existem = [...TIPOS_DE_AVISO.map((t) => t.tipo as string), ...Object.keys(AVISOS_DE_SEGURANCA)];
    for (const t of AVISOS_OBRIGATORIOS) expect(existem).toContain(t);
    expect(ehAvisoObrigatorio('impressora')).toBe(false);
    expect(ehAvisoObrigatorio(undefined)).toBe(false);
  });

  it('o modelo dele na Meta é outro, com o mesmo botão — e o toque do "segurei" é lido', () => {
    expect(MODELO_DO_OBRIGATORIO.nome).not.toBe(MODELO_DO_AVISO.nome);
    expect(MODELO_DO_OBRIGATORIO.botao).toBe(MODELO_DO_AVISO.botao);
    const id = '0b9f6c2e-3a1d-4c5e-9f00-12ab34cd56ef';
    expect(toqueNoModelo(`mister:trava:${id}`)).toEqual({ tipo: 'trava', id });
  });
});

describe('Mister — o aviso obrigatório de quem respondeu PARAR AVISOS, na tela', () => {
  it('sem restrição, todos veem; a do gerente, ele e o presidente; a do presidente, só ele', () => {
    const quem = ['presidente', 'gerente', 'supervisao', 'execucao', null];
    expect(quem.map((n) => veNaTela(undefined, n))).toEqual([true, true, true, true, true]);
    expect(quem.map((n) => veNaTela('gerente', n))).toEqual([true, true, false, false, false]);
    expect(quem.map((n) => veNaTela('presidente', n))).toEqual([true, false, false, false, false]);
  });
  it('a trilha com uma entrega comum à tela vale para todos, mesmo com outra restrita', () => {
    expect(soDaTela([{ destino: 'tela', so: 'presidente' }, { destino: 'dms' }])).toBe('presidente');
    expect(soDaTela([{ destino: 'tela', so: 'presidente' }, { destino: 'tela', so: 'gerente' }])).toBe('gerente');
    expect(soDaTela([{ destino: 'tela', so: 'presidente' }, { destino: 'tela' }])).toBeUndefined();
    expect(soDaTela([{ destino: 'presidente' }])).toBeUndefined();
    expect(soDaTela(null)).toBeUndefined();
  });
});

describe('Mister — os textos das travas', () => {
  it('o "segurei os próximos" diz onde ver, e só manda ao Histórico quem tem o Histórico (o presidente)', () => {
    expect(TEXTOS_DAS_TRAVAS.segurei(true)).toContain('Todos estão no Regem, em Mister › Histórico.');
    expect(TEXTOS_DAS_TRAVAS.segurei(false)).toContain('o presidente vê a lista em Mister › Histórico');
    for (const t of [TEXTOS_DAS_TRAVAS.segurei(true), TEXTOS_DAS_TRAVAS.segurei(false)]) {
      expect(t).toContain('O que é obrigatório continua chegando aqui');
      expect(t).not.toMatch(/teto|limite|enxurrada|erro/i);
    }
    // Cabe no parâmetro do modelo como está (a Meta recusa quebra de linha).
    expect(parametro(TEXTOS_DAS_TRAVAS.segureiNoModelo)).toBe(TEXTOS_DAS_TRAVAS.segureiNoModelo);
  });

  it('o aviso da enxurrada à DMS: um por empresa, com as contagens e os assuntos — sem pessoa nem telefone', () => {
    const s = situacaoDaEnxurrada({ tenantId: 't', segurados: 88, pessoas: 2, assuntos: ['impressora', 'regra'], desde: '20/12 14:02' });
    expect(s).toMatchObject({ tenantId: 't', unidadeId: null, tipo: 'enxurrada_de_avisos', chave: 'enxurrada', dados: { segurados: 88, pessoas: 2, assuntos: ['impressora', 'regra'] } });
    expect(s.titulo).toBe('Enxurrada de avisos do Mister: 88 segurados para 2 pessoas');
    expect(s.detalhe).toContain('Desde 20/12 14:02');
    expect(situacaoDaEnxurrada({ tenantId: 't', segurados: 1, pessoas: 1, assuntos: [], desde: 'x' }).titulo).toBe('Enxurrada de avisos do Mister: 1 segurado para 1 pessoa');
  });
});

describe('Mister — o diário (mig 592)', () => {
  const migration = readFileSync(join(__dirname, '../../../../database/migrations/592_mister_diario.sql'), 'utf8');
  it('a migration é só da nuvem, guarda os mesmos 180 dias do código e não apaga objeto', () => {
    expect(migration.startsWith('-- @cloud-only')).toBe(true);
    expect(migration).toContain(`${DIARIO_GUARDA_DIAS} days`);
    expect(migration.replace(/--.*$/gm, '')).not.toMatch(/\bdrop\b/i);
  });
  it('toda mensagem que o Mister manda por conta própria pede a vez: os seis caminhos', () => {
    // Caminho novo de envio por conta própria entra aqui (e no serviço das travas).
    const origens: Record<string, string> = {
      'mister-avisos.service.ts': 'aviso',
      'mister-regras.service.ts': 'regra',
      'mister-vigia.service.ts': 'lembrete',
      'mister-relatorios.service.ts': 'relatorio',
      'mister-padroes.service.ts': 'sugestao',
      'mister-acoes.service.ts': 'pedido',
    };
    for (const [arquivo, origem] of Object.entries(origens)) {
      const codigo = readFileSync(join(__dirname, arquivo), 'utf8');
      expect(codigo).toContain('.pedirVez(');
      expect(codigo).toContain(`origem: '${origem}'`);
      expect(migration).toContain(`'${origem}'`);
    }
  });
});
