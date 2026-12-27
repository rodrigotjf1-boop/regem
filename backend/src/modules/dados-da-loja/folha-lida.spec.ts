import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GUARDA_DAS_FOTOS, PRINCIPAIS } from './folha-lida';
import { linhaDaTabela } from './folha.regras';
import { MAPA } from './mapa-dos-dados';

// A folha diz por quantos dias cada foto fica, e quem apaga são outras rotinas, com o número escrito dentro delas. Se alguém mudar o prazo lá, a
// folha tem de mudar junto: ela é o que a loja mostra a quem pergunta.

const fonte = (caminho: string): string => readFileSync(join(__dirname, '..', caminho), 'utf8');
const numero = (texto: string, regra: RegExp): number => Number(regra.exec(texto)?.[1]);

describe('os prazos da folha são os das rotinas que apagam', () => {
  it('a foto do ponto, a da vistoria e a do desperdício, e a da tarefa', () => {
    const daOperacao = /async expurgarFotosOperacao\([\s\S]*?\n {2}\}\n/.exec(fonte('jobs/jobs.service.ts').replace(/\r\n/g, '\n'))?.[0] ?? '';
    expect(daOperacao).toContain("['desperdicio', 'vistoria']");
    expect({
      ponto: numero(fonte('ponto/ponto.service.ts'), /const RETENCAO_FOTO_DIAS = (\d+);/), vistoria: numero(daOperacao, /const RETENCAO_DIAS = (\d+);/),
      tarefa: numero(fonte('tarefa/tarefa-instancia.service.ts'), /const expurgo = fotos\.length\s*\? new Date\(Date\.now\(\) \+ (\d+) \* 86400000\)/),
    }).toEqual(GUARDA_DAS_FOTOS);
  });

  it('a tabela que responde "a loja tem isto?" é da mesma linha no mapa', () => {
    for (const [linha, tabelas] of Object.entries(PRINCIPAIS)) {
      const noMapa = tabelas.map((t) => [t, [...new Set(MAPA.filter((l) => l.tabela === t).map(linhaDaTabela))]]);
      expect(noMapa).toEqual(tabelas.map((t) => [t, [linha]]));
    }
  });
});
