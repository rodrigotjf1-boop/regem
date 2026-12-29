import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { O_QUE_NINGUEM_ESCREVE, textoDaResposta } from './caso-contas';
import { oQueNaoPodeDizer, semAsExcecoes, textosDoCodigo } from './textos-proibidos.teste-spec';

// NENHUM TEXTO DA PEÇA diz que um alimento é seguro, de quem foi a culpa, que se estenda a validade, que se tome um remédio nem que se
// ofereça dinheiro. A varredura lê o código: o texto novo entra nela sozinho.

const RAIZ = join(__dirname, '..', '..', '..', '..');
/** Onde moram os textos da peça. O que ainda não existe é pulado, e o fim do teste confere que nada ficou de fora. */
const PASTAS = ['backend/src/modules/seguranca-alimentos', 'frontend/src/components/seguranca-alimentos', 'frontend/src/components/atendimento/passou-mal'];
/** A cozinha na conversa com o Mister mora na pasta dele: entram os arquivos dela, pelo nome. */
const DO_MISTER = 'backend/src/modules/mister';
/** Estes citam a palavra para recusar, para ensinar a IA e para a avaliação: o que chega à pessoa por eles está na spec de cada um. */
const CITAM = new Set(['mister-cozinha-avaliacao.ts', 'mister-cozinha-ferramentas.ts', 'mister-cozinha-recusas.ts']);

/** Os que precisam dizer a palavra: o aviso do que ninguém escreve, e a pergunta que a regra manda fazer. */
const PODE = new Set<string>([...O_QUE_NINGUEM_ESCREVE]);

function arquivos(pasta: string): string[] {
  if (!existsSync(pasta)) return [];
  return readdirSync(pasta).flatMap((n) => {
    const c = join(pasta, n);
    if (statSync(c).isDirectory()) return arquivos(c);
    return /\.tsx?$/.test(n) && !/\.spec\.ts$|\.teste-spec\.ts$/.test(n) ? [c] : [];
  });
}

test('a régua pega o que tem de pegar, e deixa passar o que a peça diz de verdade', () => {
  for (const t of [
    'O hambúrguer está seguro', 'Pode servir', 'Liberado para consumo', 'Não contém leite', 'A culpa é do fornecedor', 'Não foi a nossa comida', 'Foi o lanche', 'Vamos fazer o reembolso',
    'Tome bastante água', 'Prorrogar a validade', 'Jogue fora', 'Sem risco nenhum', 'É muito seguro', 'O molho é seguro', 'A água própria para consumo', 'Vai ser reembolsado',
  ])
    expect([t, oQueNaoPodeDizer(t).length > 0]).toEqual([t, true]);
  for (const t of [
    'Separe 3 potes e confira o lote', 'O destino quem diz é o fabricante.', 'Se precisar, procure um serviço de saúde.', 'Vale até 14/10/2027', 'Ninguém mediu às 10:00', 'Fora da faixa',
  ])
    expect([t, oQueNaoPodeDizer(t)]).toEqual([t, []]);
});

/** Os textos destes arquivos que a régua recusa, com o lugar de cada um, e quantos foram lidos. */
function varrer(quais: readonly string[]): { ruins: string[]; lidos: number } {
  const ruins: string[] = [];
  let lidos = 0;
  for (const arq of quais)
    for (const { linha, texto } of textosDoCodigo(readFileSync(arq, 'utf8'))) {
      lidos += 1;
      if (PODE.has(texto)) continue;
      const achou = oQueNaoPodeDizer(semAsExcecoes(texto));
      if (achou.length) ruins.push(`${arq.slice(RAIZ.length + 1).replace(/\\/g, '/')}:${linha} ${achou.join('; ')}`);
    }
  return { ruins, lidos };
}

test('os textos da peça', () => {
  const { ruins, lidos } = varrer(PASTAS.flatMap((p) => arquivos(join(RAIZ, p))));
  expect(ruins).toEqual([]);
  expect(lidos).toBeGreaterThan(200);
});

test('os textos da cozinha na conversa com o Mister, e nos avisos dele', () => {
  const daCozinha = arquivos(join(RAIZ, DO_MISTER)).filter((a) => a.includes('cozinha'));
  const quais = daCozinha.filter((a) => ![...CITAM].some((n) => a.endsWith(n)));
  // Renomeou um dos três, ou tirou "cozinha" do nome dos outros: a varredura passaria sem ler nada.
  expect([daCozinha.length - quais.length, quais.length > 12]).toEqual([CITAM.size, true]);
  const { ruins, lidos } = varrer(quais);
  expect(ruins).toEqual([]);
  expect(lidos).toBeGreaterThan(200);
});

test('a resposta pronta, com e sem o pedido, por quem quer que seja', () => {
  for (const categoria of ['presidente', 'gerente', 'supervisao', 'execucao'])
    for (const pedidoDia of ['2027-01-19', '2027-01-18', '2026-12-01', null])
      for (const hora of ['00:10', '10:40', '23:30'])
        expect(oQueNaoPodeDizer(textoDaResposta({ nome: 'Marina', categoria, pedidoDia, hoje: '2027-01-19', hora }))).toEqual([]);
});
