import {
  DA_LOJA_PARA_A_FILA, Incidente, LeituraDaFonte, MAXIMO_POR_VOLTA, UsoDoAgente, VoltaPronta, marcaDe, nomeDoAgente, voltaDaProvaDoAtendente, voltaDaProvaDoMister,
  voltaDasDependencias, voltaDe, voltaDoAuditor, voltaDosIncidentes,
} from './vigias-no-hub';
import { REGRAS_DO_VIGIA } from '../vigia/vigia.regras';

// O que os outros vigias do Regem mandam à fila de achados do hub (AG4, fase 4). Os limites são os do contrato do hub
// (`docs/console-hub.md`, `POST /achados`): fora deles a volta é recusada inteira.

const ONDE = 'https://app.exemplo.com/distribuicao';
const AGORA = new Date('2026-12-20T12:00:00Z');
const SERVIDOR = 'abcdef01-2345-4678-9abc-def012345678';
const chaves = (v: VoltaPronta) => v.achados.map((a) => a.chave);

/** O contrato do hub, campo a campo. */
function cabeNoHub(v: VoltaPronta) {
  expect(v.achados.length).toBeLessThanOrEqual(MAXIMO_POR_VOLTA);
  expect(new Set(v.achados.map((a) => a.chave)).size).toBe(v.achados.length);
  for (const r of v.regras_conferidas ?? []) expect(r).toMatch(/^[a-z][a-z0-9_]{2,60}$/);
  for (const a of v.achados) {
    expect(a.regra).toMatch(/^[a-z][a-z0-9_]{2,60}$/);
    expect(a.chave.length).toBeLessThanOrEqual(120);
    expect(a.titulo.length).toBeLessThanOrEqual(200);
    expect(a.consequencia.length).toBeLessThanOrEqual(600);
    expect(a.evidencia!.length).toBeGreaterThan(0);
    expect(a.evidencia!.length).toBeLessThanOrEqual(1000);
    expect((a.prova_em ?? '').length).toBeLessThanOrEqual(300);
    expect((a.conserto ?? '').length).toBeLessThanOrEqual(600);
  }
}

describe('a volta', () => {
  const um = { regra: 'caso_reprovado', chave: 'c', assunto: 'agente', gravidade: 'media', titulo: 't', consequencia: 'c', evidencia: 'e' } as const;

  it('passou do teto: vai o que cabe, e nenhuma regra conta como conferida (o que ficou de fora não fechou)', () => {
    const cheia = voltaDe('prova_mister', ['caso_reprovado'], Array.from({ length: MAXIMO_POR_VOLTA + 1 }, (_, i) => ({ ...um, chave: `c${i}` })));
    expect(cheia.achados).toHaveLength(MAXIMO_POR_VOLTA);
    expect(cheia).not.toHaveProperty('regras_conferidas');
    expect(voltaDe('prova_mister', ['caso_reprovado'], Array.from({ length: MAXIMO_POR_VOLTA }, (_, i) => ({ ...um, chave: `c${i}` }))).regras_conferidas).toEqual(['caso_reprovado']);
  });

  it('a marca: a ordem não conta; um achado a mais, um texto diferente ou uma regra a mais contam', () => {
    const a = { ...um, chave: 'a' };
    const b = { ...um, chave: 'b' };
    const base = marcaDe(voltaDe('prova_mister', ['caso_reprovado'], [a, b]));
    expect(marcaDe(voltaDe('prova_mister', ['caso_reprovado'], [b, a]))).toBe(base);
    expect(marcaDe(voltaDe('prova_mister', ['caso_reprovado'], [a]))).not.toBe(base);
    expect(marcaDe(voltaDe('prova_mister', ['caso_reprovado'], [a, { ...b, evidencia: 'outra' }]))).not.toBe(base);
    expect(marcaDe(voltaDe('prova_mister', [], [a, b]))).not.toBe(base);
  });
});

describe('as dependências', () => {
  const leitura = (o: Partial<LeituraDaFonte> = {}): LeituraDaFonte => ({
    fonte: 'node', nome: 'Node.js', mudouEm: null, decidida: false, conferidaEm: '2026-12-20T06:07:00.000Z', lidaEm: '2026-12-20T06:07:00.000Z', falha: null, ...o,
  });

  it('a vencida vai com a chave da peça (é a mesma em todos os produtos) e não pede aviso na hora: o Regem já mandou o e-mail', () => {
    const v = voltaDasDependencias([{ item: 'flutter', nome: 'Flutter', textos: ['a versão em uso saiu do suporte'] }], [leitura()], AGORA, ONDE);
    cabeNoHub(v);
    expect(v).toMatchObject({ vigia: 'dependencias', regras_conferidas: ['dependencia_vencida', 'fonte_mudou', 'fonte_sem_leitura'] });
    expect(v.achados).toEqual([expect.objectContaining({ regra: 'dependencia_vencida', chave: 'flutter', assunto: 'peca', gravidade: 'media', evidencia: 'a versão em uso saiu do suporte' })]);
  });

  it('a página que mudou: só a que ninguém decidiu, e mudar de novo reabre (o alvo é o instante da mudança)', () => {
    const mudouEm = '2026-12-19T02:30:00.000Z';
    const v = voltaDasDependencias([], [leitura({ mudouEm }), leitura({ fonte: 'meta', nome: 'Meta', mudouEm, decidida: true })], AGORA, ONDE);
    cabeNoHub(v);
    expect(v.achados).toEqual([expect.objectContaining({ regra: 'fonte_mudou', chave: 'fonte:node', alvo: mudouEm, gravidade: 'baixa' })]);
    // 02:30 em Greenwich ainda é o dia anterior na loja
    expect(v.achados[0].evidencia).toContain('mudou em 18/12/2026');
  });

  it('a página sem leitura: só depois de 7 dias, e só quando a última tentativa falhou', () => {
    const ha = (dias: number) => new Date(AGORA.getTime() - dias * 86_400_000).toISOString();
    const lista = (conferidaEm: string, lidaEm: string) => chaves(voltaDasDependencias([], [leitura({ conferidaEm, lidaEm, falha: 'HTTP 503' })], AGORA, ONDE));
    expect(lista(ha(7), ha(0))).toEqual([]);
    expect(lista(ha(7.1), ha(0))).toEqual(['leitura:node']);
    expect(lista(ha(30), ha(30))).toEqual([]);
  });
});

describe('os incidentes da loja', () => {
  const incidente = (o: Partial<Incidente> = {}): Incidente => ({
    regra: 'disco_baixo', chave: `srv:${SERVIDOR}`, gravidade: 'critico', equipamentoId: SERVIDOR, evidencia: { livreMb: 900, minimoMb: 2048 }, primeiraEm: '2026-12-20T02:00:00.000Z', ...o,
  });

  it('toda regra do vigia está na tabela, menos a da impressora, que a loja resolve', () => {
    expect([...REGRAS_DO_VIGIA].filter((r) => !DA_LOJA_PARA_A_FILA[r])).toEqual(['impressora_parada']);
    expect(Object.keys(DA_LOJA_PARA_A_FILA).filter((r) => !(REGRAS_DO_VIGIA as readonly string[]).includes(r))).toEqual([]);
  });

  it('o disco cheio vai com o código curto do servidor, sem o código inteiro; nunca crítica', () => {
    const v = voltaDosIncidentes([incidente()], null, AGORA, ONDE);
    cabeNoHub(v);
    expect(v.achados).toHaveLength(1);
    expect(v.achados[0]).toMatchObject({ regra: 'disco_baixo', chave: `disco_baixo:srv:${SERVIDOR}`, gravidade: 'alta', titulo: 'Disco quase cheio no servidor de uma loja (abcdef01)' });
    expect(v.achados[0].evidencia).toBe('Aberto desde 19/12/2026.\n900 MB livres.');
    expect([v.achados[0].titulo, v.achados[0].evidencia].join()).not.toContain(SERVIDOR);
  });

  it('o que passa sozinho não vai: o servidor desligado à noite só depois de 48 h; o resto, pelo tempo de cada regra', () => {
    const ha = (horas: number, regra: string) => incidente({ regra, primeiraEm: new Date(AGORA.getTime() - horas * 3_600_000).toISOString(), evidencia: {} });
    const vai = (horas: number, regra: string) => voltaDosIncidentes([ha(horas, regra)], null, AGORA, ONDE).achados.length === 1;
    for (const [regra, r] of Object.entries(DA_LOJA_PARA_A_FILA)) {
      expect([regra, vai(r.horas - 0.1, regra), vai(r.horas, regra)]).toEqual([regra, false, true]);
    }
    expect(DA_LOJA_PARA_A_FILA.servidor_sem_sinal.horas).toBe(48);
    expect(vai(500, 'impressora_parada')).toBe(false);
  });

  it('dois problemas no mesmo servidor são dois achados; o texto livre (erro, nome) não sai', () => {
    const v = voltaDosIncidentes(
      [incidente(), incidente({ regra: 'backup_atrasado', gravidade: 'atencao', evidencia: { nuncaReportou: false, horas: 60, erro: 'C:\\Hamburgueria do Zé\\backup' } })],
      null, AGORA, ONDE,
    );
    cabeNoHub(v);
    expect(v.achados.map((a) => [a.regra, a.gravidade])).toEqual([['disco_baixo', 'alta'], ['backup_atrasado', 'media']]);
    expect(v.achados[1].evidencia).toContain('Última cópia há 60 horas.');
    expect(JSON.stringify(v)).not.toContain('Hamburgueria');
  });

  it('o WhatsApp só é conferido na hora dele: fora dela, a regra não entra e não fecha nada', () => {
    const numero = { empresaId: SERVIDOR, dias: 20, ultima: '2026-12-16T01:00:00.000Z' };
    expect(voltaDosIncidentes([], null, AGORA, ONDE).regras_conferidas).not.toContain('whatsapp_sem_receber');
    expect(voltaDosIncidentes([], [], AGORA, ONDE).regras_conferidas).toContain('whatsapp_sem_receber');
    const v = voltaDosIncidentes([], [numero], AGORA, ONDE);
    cabeNoHub(v);
    expect(v.achados[0]).toMatchObject({ regra: 'whatsapp_sem_receber', gravidade: 'media', chave: `whatsapp:${SERVIDOR}` });
    expect(v.achados[0].evidencia).toBe('Recebia em 20 dias dos últimos 28. A última mensagem chegou em 15/12/2026.');
  });
});

describe('o auditor dos agentes', () => {
  const HOJE = '2026-12-20';
  const dia = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
  const uso = (o: Partial<UsoDoAgente> = {}): UsoDoAgente => ({ recurso: 'atendente', dia: dia(19), chamadas: 100, falhas: 0, custoUsd: 0.5, ...o });
  const semana = (custoUsd: number, dias = 7) => Array.from({ length: dias }, (_, i) => uso({ dia: dia(18 - i), custoUsd }));

  it('o gasto de ontem: mais de 4 vezes a média, pelo menos US$ 1 e uma semana de uso antes', () => {
    const acha = (ontem: number, antes: UsoDoAgente[]) => chaves(voltaDoAuditor([uso({ custoUsd: ontem }), ...antes], 0, HOJE, ONDE));
    expect(acha(2.01, semana(0.5))).toEqual(['gasto:atendente']);
    expect(acha(2, semana(0.5))).toEqual([]);
    expect(acha(0.99, semana(0.01))).toEqual([]);
    expect(acha(1, semana(0.01))).toEqual(['gasto:atendente']);
    expect(acha(50, semana(0.5, 6))).toEqual([]);
    // o dia de hoje ainda está correndo: não entra
    expect(chaves(voltaDoAuditor([uso({ dia: HOJE, custoUsd: 90 }), ...semana(0.5)], 0, HOJE, ONDE))).toEqual([]);
  });

  it('a IA que falha: pelo menos 10 falhas e uma em cada cinco', () => {
    const acha = (chamadas: number, falhas: number) => chaves(voltaDoAuditor([uso({ chamadas, falhas })], 0, HOJE, ONDE));
    expect(acha(50, 10)).toEqual(['falha:atendente']);
    expect(acha(51, 10)).toEqual([]);
    expect(acha(9, 9)).toEqual([]);
  });

  it('o teto do Mister; sem ler o diário, a regra não entra e não fecha nada', () => {
    expect(chaves(voltaDoAuditor([], 10, HOJE, ONDE))).toEqual(['mister:teto']);
    expect(chaves(voltaDoAuditor([], 9, HOJE, ONDE))).toEqual([]);
    expect(voltaDoAuditor([], 0, HOJE, ONDE).regras_conferidas).toContain('teto_de_mensagens');
    expect(voltaDoAuditor([], null, HOJE, ONDE).regras_conferidas).toEqual(['gasto_da_ia', 'ia_falhando']);
  });

  it('os três juntos cabem no contrato, com o nome do agente em português', () => {
    const v = voltaDoAuditor([uso({ recurso: 'mister_perguntas', custoUsd: 9, falhas: 40 }), ...semana(0.5).map((u) => ({ ...u, recurso: 'mister_perguntas' }))], 12, HOJE, ONDE);
    cabeNoHub(v);
    expect(v.achados.map((a) => a.titulo)).toEqual([
      'Mister (perguntas): gastou muito mais IA que o costume',
      'Mister (perguntas): a IA falhou em boa parte das vezes',
      'O teto do Mister segurou muitas mensagens',
    ]);
    expect(v.achados[0].evidencia).toContain('Ontem, 19/12/2026: US$ 9,00 em 100 chamadas. A média dos 7 dias com uso antes dele é US$ 0,50.');
    expect(nomeDoAgente('algo_novo')).toBe('algo novo');
  });
});

describe('as provas dos agentes', () => {
  const rodada = (casos: Record<string, any>[]) => ({ terminadaEm: '2026-12-11T01:00:00.000Z', versao: 'ab12cd34', casos });

  it('o Mister: só o caso que errou, com o que falhou', () => {
    const v = voltaDaProvaDoMister(rodada([{ id: 'venda-hoje', pergunta: 'Quanto vendi hoje?', ok: true, falhas: [] }, { id: 'venda-mes', pergunta: 'Quanto vendi no mês?', ok: false, falhas: ['valor sem origem'], resposta: 'texto' }]), ONDE);
    cabeNoHub(v);
    expect(v.regras_conferidas).toEqual(['caso_reprovado']);
    expect(v.achados).toHaveLength(1);
    expect(v.achados[0]).toMatchObject({ chave: 'venda-mes', titulo: 'O Mister errou a pergunta da prova: "Quanto vendi no mês?"', evidencia: 'Rodada de 10/12/2026, versão ab12cd34.\nvalor sem origem' });
  });

  it('o atendente: não resolveu, ou errou a equipe; a situação que ficou de fora (nula) não é falha', () => {
    const caso = (id: string, resolveu: boolean | null, equipe: boolean | null) => ({ id, titulo: `Situação ${id}`, resolveu, resolveuMotivo: 'sem o pedido', equipe, equipeMotivo: 'não chamou', conversa: [{ de: 'cliente', texto: 'segredo' }] });
    const v = voltaDaProvaDoAtendente(rodada([caso('C1', true, true), caso('C2', false, true), caso('C3', true, false), caso('C4', null, null), caso('C5', false, false)]), ONDE);
    cabeNoHub(v);
    expect(v.achados.map((a) => [a.chave, a.evidencia!.split('\n').slice(1)])).toEqual([
      ['C2', ['Resolver: sem o pedido']],
      ['C3', ['Equipe: não chamou']],
      ['C5', ['Resolver: sem o pedido', 'Equipe: não chamou']],
    ]);
    expect(JSON.stringify(v)).not.toContain('segredo');
  });
});
