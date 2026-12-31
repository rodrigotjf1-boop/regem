import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// ERR-593: nos modelos 5.5 o raciocínio vem ligado e conta no `max_tokens`. Um teto do tamanho da resposta corta o texto, às vezes
// sem sobrar nada. Esta conferência reprova teto escrito à mão abaixo do mínimo em qualquer chamada de IA do backend.

const RAIZ = join(__dirname, '..', '..');
const MINIMO = 1500;
/** A prova da chave só precisa de uma resposta qualquer: não usa o texto. */
const PODE_SER_MENOR = ['modules/ia/ia-empresa.service.ts'];

function arquivos(pasta: string): string[] {
  return readdirSync(pasta).flatMap((n) => {
    const c = join(pasta, n);
    if (statSync(c).isDirectory()) return arquivos(c);
    return n.endsWith('.ts') && !n.includes('.spec.') && !n.includes('teste-spec') ? [c] : [];
  });
}

describe('o teto de saída das chamadas de IA (ERR-593)', () => {
  it(`nenhuma chamada escreve teto abaixo de ${MINIMO}`, () => {
    const baixos: string[] = [];
    for (const c of arquivos(RAIZ)) {
      const nome = relative(RAIZ, c).replace(/\\/g, '/');
      if (PODE_SER_MENOR.includes(nome)) continue;
      for (const m of readFileSync(c, 'utf8').matchAll(/\b(?:maxTokens|max_tokens):\s*([\d_]+)/g)) {
        if (Number(m[1].replace(/_/g, '')) < MINIMO) baixos.push(`${nome}: ${m[0]}`);
      }
    }
    expect(baixos).toEqual([]);
  });

  it('os tetos em constante também', () => {
    const { SAIDA_DO_AVISO_ESCRITO } = require('../mister/mister-avisos-escritos');
    const { SAIDA_DO_MENTOR } = require('../mister/mister-instrucoes');
    const { SAIDA_MAX_TOKENS } = require('../mister/mister-sentinela');
    const { MAX_TOKENS_DA_FOTO, MAX_TOKENS_DA_LISTA_LIDA } = require('../mister/mister-midia.regras');
    const { MAX_TOKENS_DO_DOCUMENTO, MAX_TOKENS_DA_NOTA } = require('../../common/documento-por-foto');
    const { TETOS, SAIDA_DO_RELATORIO } = require('../mister/mister-agente.regras');
    const { CONFERENCIA } = require('../atendente/fora-do-assunto');
    const { SAIDA_DA_LEITURA_DA_PRE } = require('../vagas/pre-entrevista/portao');
    const { SAIDA_DO_RESUMO_DA_PRE } = require('../vagas/pre-entrevista/resumo.service');
    const { MAX_TOKENS_DA_LEITURA } = require('../vencimentos/leitura-do-papel');
    const { MAX_TOKENS_DA_FICHA, MAX_TOKENS_DA_SEGUNDA } = require('../vencimentos/leitor/leitura-em-passos');
    const { SAIDA_DA_RESPOSTA } = require('../avaliacoes-resposta/proposta');
    const { SAIDA_DA_NOITE } = require('../mister/perfil/perfil.noite');
    const { SAIDA_DA_AULA } = require('../treino-equipe/proposta-da-aula');
    for (const t of [SAIDA_DA_AULA.maxTokens, SAIDA_DA_NOITE, MAX_TOKENS_DA_FICHA, MAX_TOKENS_DA_SEGUNDA,SAIDA_DO_AVISO_ESCRITO, SAIDA_DO_MENTOR, SAIDA_MAX_TOKENS, MAX_TOKENS_DA_FOTO, MAX_TOKENS_DA_LISTA_LIDA, MAX_TOKENS_DO_DOCUMENTO, MAX_TOKENS_DA_NOTA, TETOS.maxTokens, TETOS.maxTokensDaAnalise, CONFERENCIA.maxTokens, SAIDA_DO_RELATORIO.maxTokens, SAIDA_DA_LEITURA_DA_PRE.maxTokens, SAIDA_DO_RESUMO_DA_PRE.maxTokens, MAX_TOKENS_DA_LEITURA, SAIDA_DA_RESPOSTA.maxTokens]) {
      expect(t).toBeGreaterThanOrEqual(MINIMO);
    }
    expect(TETOS.maxTokensDaAnalise).toBeGreaterThan(TETOS.maxTokens);
  });

  it('o relatório do Mister tem espaço para o texto inteiro e esforço escrito (ERR-1791)', () => {
    const { TETOS, SAIDA_DO_RELATORIO } = require('../mister/mister-agente.regras');
    // O texto longo com o raciocínio ligado do Haiku 5.5: bem acima do teto da conversa, e a nova tentativa com MENOS esforço.
    expect(SAIDA_DO_RELATORIO.maxTokens).toBeGreaterThanOrEqual(4 * TETOS.maxTokens);
    expect(SAIDA_DO_RELATORIO.esforco).toBe('medium');
    expect(SAIDA_DO_RELATORIO.esforcoNoCorte).toBe('low');
    // A chamada cabe no prazo total, que fica longe da vez dada como interrompida (30 min).
    expect(SAIDA_DO_RELATORIO.prazoDaChamadaMs).toBeLessThanOrEqual(SAIDA_DO_RELATORIO.prazoMs);
    expect(SAIDA_DO_RELATORIO.prazoMs).toBeLessThan(30 * 60_000);
  });
});
