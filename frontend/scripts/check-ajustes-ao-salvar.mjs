// OS AJUSTES AO SALVAR (ERR-1521 e ERR-2043). A peça comum `components/ui/ajustes.tsx` trava só os botões durante o salvar, e não os campos. O
// que a pessoa muda enquanto a resposta vem tem de continuar na tela, por salvar: trocar TODOS os valores pelo que voltou desfazia a mudança
// sem aviso. Confere, em toda tela que usa a peça:
//   1) a resposta do salvar entra por `valoresDepoisDeSalvar` (`lib/ajustes-depois-de-salvar.ts`), ou a tela está na lista de quem faz do seu
//      jeito, com o motivo;
//   2) nenhuma troca os valores da tela num efeito sobre o que está gravado (o jeito de o defeito voltar sem ninguém ver);
//   3) a lista não envelhece: quem saiu da tela, ou passou a usar a ajuda, sai dela.
// Uso: npm run check:ajustes-ao-salvar
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

const DO_SEU_JEITO = {
  'app/impressao/page.tsx': 'as regras usam `depoisDaGravacao`; o texto anota o que foi enviado como gravado, sem mexer na tela',
  'components/impressao/onde-cada-documento.tsx': 'só desenha: quem grava é app/impressao/page.tsx',
  'components/conciliacao/ajustes-da-conciliacao.tsx': 'só troca o que a pessoa não mexeu',
  'components/cozinha/ajustes-da-cozinha.tsx': '`juntarCampos`, campo a campo',
  'components/financeiro/agenda/ajustes-da-agenda.tsx': 'guarda só o que foi mexido, e salva num diálogo que cobre a tela',
  'components/financeiro/contas/ajustes-das-contas.tsx': 'um ajuste só, comparado com o que foi enviado',
  'components/financeiro/pacote/ajustes-do-pacote.tsx': 'guarda só o que foi mexido, e salva num diálogo que cobre a tela',
  'components/prazos-pessoas/ajustes-dos-prazos.tsx': 'guarda só o que foi mexido, e tira o que foi enviado',
};

const arquivos = readdirSync(src, { recursive: true })
  .map((a) => relative('.', String(a)).replace(/\\/g, '/'))
  .filter((a) => a.endsWith('.tsx') && a !== 'components/ui/ajustes.tsx');
/** Quem desenha a peça comum: o tipo `Ajustes` de outras telas (`useState<Ajustes | null>`) não é ela. */
const usaAPeca = (t) => t.includes("from '@/components/ui/ajustes'") && /<Ajustes(\s*$|\s+\w+=)/m.test(t);
const usam = new Map(arquivos.map((a) => [a, readFileSync(join(src, a), 'utf8')]).filter(([, t]) => usaAPeca(t)));
assert.ok(usam.size >= 20, `só achei ${usam.size} telas com a peça de ajustes: a busca deixou de achar`);

const semAjuda = [...usam].filter(([a, t]) => !t.includes('valoresDepoisDeSalvar(') && !(a in DO_SEU_JEITO)).map(([a]) => a);
assert.deepEqual(semAjuda, [], `a resposta do salvar entra por \`valoresDepoisDeSalvar\`: o ajuste mudado enquanto outro salva não pode voltar ao gravado`);

const noEfeito = [...usam].filter(([, t]) => /useEffect\(\(\) => \{?\s*setValores\(/.test(t)).map(([a]) => a);
assert.deepEqual(noEfeito, [], 'um efeito troca todos os valores da tela pelo gravado: o que a pessoa mudou se perde');

const velhas = Object.keys(DO_SEU_JEITO).filter((a) => !usam.has(a) || usam.get(a).includes('valoresDepoisDeSalvar('));
assert.deepEqual(velhas, [], 'tire da lista `DO_SEU_JEITO`: a tela não existe mais, ou já usa a ajuda');

console.log(`ajustes ao salvar: ${usam.size} telas conferidas, ${Object.keys(DO_SEU_JEITO).length} do seu jeito`);
