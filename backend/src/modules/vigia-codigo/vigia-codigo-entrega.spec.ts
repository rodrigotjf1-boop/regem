import { FORMATO_DA_CHAVE, MAX_CORPO, arquivoNormalizado, conferirEntregaDoVigia, destinoDaDecisao, impressaoDoAchado, letrasDe, linkDaDecisao } from './vigia-codigo-entrega';
import { emailDosAchados } from './vigia-codigo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A conferência da entrega do vigia de código (VG-8, V158): só os campos da lista, cada um com o tamanho; o resto 400 com o
// motivo. A impressão do achado (VG-5) e o destino das decisões (VG-7).

const base = () => ({
  versao: 1,
  sessao: 'session_01ABCdef-23',
  tipo: 'curta',
  iniciada_em: '2026-12-09T20:04:00Z',
  sem_commits: false,
  commits: [{ sha: '2111a1c', titulo: 'feat(chat): o chat do iFood e da 99 (#1700)' }],
  testes: { suites: 233, verdes: 3636, falhas: 0 },
  ambiente: 'Node v24.22.1, Postgres 16',
  frontend: 'npm test e tsc verdes',
  regras_v: 'li até a V171 de 171',
  falhas_do_vigia: [],
  relatorio: 'Relatório do Vigia\n- Volta: curta',
  link_da_sessao: 'https://claude.ai/code/session_01ABC',
  achados: [
    {
      tipo: 'prova',
      gravidade: 'critica',
      titulo: 'A lista de brindes lê de outra empresa',
      arquivo: 'backend/src/modules/brindes/brindes.service.ts:148',
      regra: 'multi-empresa',
      cenario: 'O gerente da empresa A…',
      prova: 'Tests: 1 failed',
      correcao: 'Pôr o tenant no where',
    },
  ],
});

const recusa = (corpo: unknown) => {
  const r = conferirEntregaDoVigia(corpo);
  expect(r.ok).toBe(false);
  return (r as any).motivo as string;
};

describe('a entrega do vigia de código (VG-8)', () => {
  it('aceita o corpo da lista e normaliza o arquivo (a linha sai do ":148")', () => {
    const r = conferirEntregaDoVigia(base());
    expect(r.ok).toBe(true);
    const e = (r as any).entrega;
    expect(e).toMatchObject({ sessao: 'session_01ABCdef-23', tipo: 'curta', semCommits: false, iniciadaEm: '2026-12-09T20:04:00.000Z' });
    expect(e.achados[0]).toMatchObject({ arquivo: 'backend/src/modules/brindes/brindes.service.ts', linha: 148, regra: 'multi-empresa', gravidade: 'critica' });
    expect(e.resumo).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a volta sem commit e sem achado (o sinal de vida) também passa', () => {
    const r = conferirEntregaDoVigia({ versao: 1, sessao: 's1', tipo: 'funda', iniciada_em: '2026-12-09T11:04:00Z', sem_commits: true });
    expect(r.ok).toBe(true);
    expect((r as any).entrega).toMatchObject({ commits: [], achados: [], testes: null, falhasDoVigia: [], relatorio: null });
  });

  it('campo fora da lista é recusado com o nome dele, no corpo, no achado, no commit e nos testes', () => {
    expect(recusa({ ...base(), extra: 1 })).toMatch(/corpo: campo fora da lista \(extra\)/);
    expect(recusa({ ...base(), achados: [{ ...base().achados[0], html: '<b>' }] })).toMatch(/achados\[0\]: campo fora da lista \(html\)/);
    expect(recusa({ ...base(), commits: [{ sha: '2111a1c', titulo: 'x', autor: 'y' }] })).toMatch(/commits\[0\]: campo fora da lista \(autor\)/);
    expect(recusa({ ...base(), testes: { suites: 1, verdes: 1, falhas: 0, puladas: 2 } })).toMatch(/testes: campo fora da lista \(puladas\)/);
  });

  it('cada campo com o valor exato: versão, tipo, data, booleano, sha, gravidade, link', () => {
    expect(recusa({ ...base(), versao: 2 })).toMatch(/versao/);
    expect(recusa({ ...base(), tipo: 'rapida' })).toMatch(/tipo/);
    expect(recusa({ ...base(), iniciada_em: 'ontem' })).toMatch(/iniciada_em/);
    expect(recusa({ ...base(), sem_commits: 'nao' })).toMatch(/sem_commits/);
    expect(recusa({ ...base(), sessao: 'a b' })).toMatch(/sessao/);
    expect(recusa({ ...base(), commits: [{ sha: 'zzz', titulo: 'x' }] })).toMatch(/commits\[0\]\.sha/);
    expect(recusa({ ...base(), achados: [{ ...base().achados[0], gravidade: 'urgente' }] })).toMatch(/gravidade/);
    expect(recusa({ ...base(), achados: [{ ...base().achados[0], tipo: 'achado' }] })).toMatch(/tipo/);
    expect(recusa({ ...base(), link_da_sessao: 'https://outro.site/x' })).toMatch(/link_da_sessao/);
    expect(recusa({ ...base(), testes: { suites: -1, verdes: 1, falhas: 0 } })).toMatch(/testes\.suites/);
    expect(recusa('texto')).toMatch(/objeto JSON/);
    expect(recusa([])).toMatch(/objeto JSON/);
  });

  it('os tamanhos: título de 5 a 200, relatório até 60 mil, 50 achados, o corpo inteiro', () => {
    expect(recusa({ ...base(), achados: [{ ...base().achados[0], titulo: 'curt' }] })).toMatch(/titulo: no mínimo 5/);
    expect(recusa({ ...base(), achados: [{ ...base().achados[0], titulo: 'x'.repeat(201) }] })).toMatch(/titulo: no máximo 200/);
    expect(recusa({ ...base(), relatorio: 'x'.repeat(60_001) })).toMatch(/relatorio: no máximo 60000/);
    expect(recusa({ ...base(), achados: Array.from({ length: 51 }, (_, i) => ({ ...base().achados[0], titulo: `achado número ${i}` })) })).toMatch(/no máximo 50/);
    expect(recusa({ ...base(), relatorio: 'x'.repeat(MAX_CORPO) })).toMatch(/o corpo passa de/);
  });

  it('o texto perde os caracteres de controle (menos a quebra de linha) e o achado repetido na mesma volta conta um', () => {
    const r = conferirEntregaDoVigia({ ...base(), relatorio: 'a\u0000b\nc\u001bd', achados: [base().achados[0], { ...base().achados[0], titulo: '  A lista de BRINDES lê de outra   empresa ' }] });
    expect(r.ok).toBe(true);
    expect((r as any).entrega.relatorio).toBe('ab\ncd');
    expect((r as any).entrega.achados).toHaveLength(1);
  });

  it('a impressão ignora espaços, maiúsculas, a linha e a barra invertida (VG-5)', () => {
    const a = impressaoDoAchado('backend/src/x.ts:10', 'V46', 'O hoje sai do banco');
    expect(impressaoDoAchado('.\\backend\\src\\x.ts:99', 'v46', 'o  HOJE sai do  banco')).toBe(a);
    expect(impressaoDoAchado('backend/src/x.ts', 'V47', 'O hoje sai do banco')).not.toBe(a);
    expect(arquivoNormalizado('backend/src/x.ts:12:5')).toEqual({ arquivo: 'backend/src/x.ts', linha: 12 });
  });

  it('o mesmo corpo dá o mesmo resumo; outro corpo, outro (a repetição diferente vira 409)', () => {
    const r1 = conferirEntregaDoVigia(base()) as any;
    const r2 = conferirEntregaDoVigia(base()) as any;
    const r3 = conferirEntregaDoVigia({ ...base(), regras_v: 'li até a V170' }) as any;
    expect(r1.entrega.resumo).toBe(r2.entrega.resumo);
    expect(r3.entrega.resumo).not.toBe(r1.entrega.resumo);
  });
});

describe('a chave e as decisões (VG-3, VG-7)', () => {
  it('o formato da chave', () => {
    expect(FORMATO_DA_CHAVE.test(`rvg_${'A'.repeat(43)}`)).toBe(true);
    expect(FORMATO_DA_CHAVE.test(`rvg_${'A'.repeat(42)}`)).toBe(false);
    expect(FORMATO_DA_CHAVE.test(`xyz_${'A'.repeat(43)}`)).toBe(false);
  });

  it('o link da decisão: só https, vazio é sem link', () => {
    expect(linkDaDecisao('')).toEqual({ ok: true, link: null });
    expect(linkDaDecisao('https://github.com/x/pull/1')).toEqual({ ok: true, link: 'https://github.com/x/pull/1' });
    expect(linkDaDecisao('javascript:alert(1)')).toMatchObject({ ok: false });
    expect(linkDaDecisao('http://github.com/x')).toMatchObject({ ok: false });
  });

  it('o motivo conta letras, não espaços nem pontuação', () => {
    expect(letrasDe('  . . . a b  ')).toBe(2);
    expect(letrasDe('não se aplica aqui')).toBe(15);
  });

  it('o destino: decidir guarda de onde saiu; desfazer volta para lá; a mesma decisão não cabe', () => {
    expect(destinoDaDecisao('novo', 'tarefa', null)).toEqual({ para: 'tarefa', anterior: 'novo' });
    expect(destinoDaDecisao('voltou', 'corrigido', null)).toEqual({ para: 'corrigido', anterior: 'voltou' });
    expect(destinoDaDecisao('tarefa', 'corrigido', 'voltou')).toEqual({ para: 'corrigido', anterior: 'voltou' });
    expect(destinoDaDecisao('corrigido', 'desfazer', 'voltou')).toEqual({ para: 'voltou', anterior: null });
    expect(destinoDaDecisao('nao_se_aplica', 'desfazer', null)).toEqual({ para: 'novo', anterior: null });
    expect(destinoDaDecisao('novo', 'desfazer', null)).toBeNull();
    expect(destinoDaDecisao('tarefa', 'tarefa', 'novo')).toBeNull();
  });
});

describe('o e-mail da volta (VG-6)', () => {
  it('leva o título, a gravidade e o arquivo — nunca a prova — e escapa o HTML', () => {
    const { assunto, html, texto } = emailDosAchados(
      [
        { id: '1', titulo: 'Lê de outra <empresa>', gravidade: 'critica', arquivo: 'backend/src/brindes.service.ts', motivo: 'novo', corrigidoEm: null },
        { id: '2', titulo: 'O hoje sai do banco', gravidade: 'alta', arquivo: 'backend/src/agenda.service.ts', motivo: 'voltou', corrigidoEm: '2026-12-02T15:00:00Z' },
      ],
      '2026-12-09T20:04:00Z',
    );
    expect(assunto).toBe('Vigia de código: 1 achado crítico novo e 1 achado que voltou');
    expect(html).toContain('Lê de outra &lt;empresa&gt;');
    expect(html).not.toContain('<empresa>');
    expect(texto).toContain('Crítica · Novo — Lê de outra <empresa> — brindes.service.ts');
    expect(texto).toContain('Alta · Voltou — O hoje sai do banco — agenda.service.ts (estava corrigido desde 02/12)');
    expect(texto).toContain('A volta de 09/12, 17:04 trouxe:');
    expect(texto).toContain('não vão por e-mail');
  });
});
