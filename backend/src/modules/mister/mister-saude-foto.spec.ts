import { naoCabeNaFicha } from '../saude-trabalho/so-datas';
import { falaDaPessoa, linhaDaMidia, perguntaComFoto } from './mister-midia.regras';
import { botoesDaFoto, falaDeOutraCoisa, FOTOS_NA_ESPERA, lerBotaoDaFoto, NOTA_DA_FOTO, perguntaDaFoto, TEXTOS_DA_FOTO } from './mister-saude-foto';

// A FOTO DO LUGAR, só a regra. O caminho inteiro, com o banco e o toque, está em `mister-saude-pg.spec.ts`.

const ID = '33333333-3333-4333-8333-333333333333';

it('a pergunta diz de quem é a ficha e o que serve; a versão guardada na conversa, não diz de quem', () => {
  expect(perguntaDaFoto('Bia, hoje')).toBe('Guardo esta foto na ficha do acidente?\nDe quem: Bia, hoje\n\nSó entra a foto do lugar, sem ninguém nela. O papel do médico não entra.');
  expect(perguntaDaFoto(null)).toBe('Guardo esta foto na ficha do acidente?\n\nSó entra a foto do lugar, sem ninguém nela. O papel do médico não entra.');
});

it('cada botão é de uma foto, e o título cabe no WhatsApp', () => {
  const todos = Array.from({ length: FOTOS_NA_ESPERA }, (_, qual) => botoesDaFoto(ID, qual)).flat();
  expect(todos.slice(-2).map((b) => [b.titulo, lerBotaoDaFoto(b.id)])).toEqual([
    ['Guardar no caso', { guardar: true, proposta: ID, qual: 9 }], ['Não é do caso', { guardar: false, proposta: ID, qual: 9 }],
  ]);
  expect(todos.filter((b) => b.titulo.length > 20 || !lerBotaoDaFoto(b.id))).toEqual([]);
  expect([`sstf:guardar:${ID}`, `sstf:guardar:${ID}:10`, `sst:ver:${ID}`, 'sstf:guardar:1:1'].map(lerBotaoDaFoto)).toEqual([null, null, null, null]);
});

it('quem escreve que é a nota, o boleto ou a lista não fala do acidente', () => {
  expect(['lança essa nota', 'boleto do gás', 'a conta de luz', 'lista de compras', 'Orçamento da coifa', 'o preço está certo?'].map(falaDeOutraCoisa)).toEqual(Array(6).fill(true));
  expect(['', null, 'foi aqui', 'anota na ficha', 'o piso estava molhado', 'conta o que houve'].map(falaDeOutraCoisa)).toEqual(Array(6).fill(false));
});

it('à IA vai só o que a pessoa escreveu junto, e que ela não viu a foto', () => {
  const p = perguntaComFoto(NOTA_DA_FOTO.visto, 'foi aqui que ela escorregou', 'ia', NOTA_DA_FOTO.nota, false);
  expect([falaDaPessoa(p), linhaDaMidia(p)]).toEqual(['foi aqui que ela escorregou', expect.stringContaining('uma foto para a ficha do acidente')]);
  expect(p).toContain('Você não viu a foto');
});

it('nenhum texto diz o que houve, nem promete o que não foi feito', () => {
  const todos = Object.values(TEXTOS_DA_FOTO);
  expect(todos.filter((t) => naoCabeNaFicha(t) || /[—–]/.test(t))).toEqual([]);
  expect(['naoChegou', 'falhou', 'semAcesso'].map((k) => /não foi guardada/.test(TEXTOS_DA_FOTO[k as keyof typeof TEXTOS_DA_FOTO]))).toEqual([true, true, true]);
});
