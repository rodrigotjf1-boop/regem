import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { nomeComCaraDeDestilado } from '../modules/cardapio/cara-de-alcool';
import { cabeNoQueSaiu, faltaNaProva } from './destilado';
import { ehFotoDaEmpresa } from './foto-da-empresa';

// O DESTILADO SÓ ENTRA COM A NOTA (mig 635), sem banco. A varredura lê o código e reprova a porta nova: todo lugar que grava `movimento_estoque`
// está na lista abaixo com o motivo, e a que sobe o saldo sem estar na lista de quem confere não passa. O efeito de cada porta, com banco, está em
// `modules/estoque/destilado-portas-pg.spec.ts`.

const SRC = join(__dirname, '..');
const arquivos = (pasta: string): string[] =>
  readdirSync(pasta, { withFileTypes: true }).flatMap((e) => {
    const c = join(pasta, e.name);
    return e.isDirectory() ? arquivos(c) : e.name.endsWith('.ts') && !/spec\.ts$/.test(e.name) ? [c] : [];
  });
const semComentario = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
const GRAVA = /insert\(\s*(?:schema\.)?movimentoEstoque\s*\)|insert\s+into\s+movimento_estoque\b/g;

/** Quem grava no razão do estoque: quantas vezes, e a função da trava que a porta chama. Sem função, por que o saldo não sobe sem nota ali. */
const PORTAS: Record<string, { vezes: number; confere?: readonly string[]; porque?: string }> = {
  'modules/compras/compras.service.ts': { vezes: 2, confere: ['provasDaEntrada(', 'gravarProvas('] },
  'modules/recebimento/recebimento.service.ts': { vezes: 2, confere: ['provasDaEntrada(', 'gravarProvas('] },
  'modules/estoque/estoque.service.ts': { vezes: 1, confere: ['recusarSemNota(', 'exigirQueCaiba('] },
  'modules/producao/producao.service.ts': { vezes: 2, confere: ['recusarSemNota('] },
  'modules/contagem/contagem.service.ts': { vezes: 1, confere: ['quantoPodeSubir(', 'cabeNoQueSaiu('] },
  'modules/estoque/movimentacoes.service.ts': { vezes: 4, confere: ['exigirProvaDaEntrada(', 'exigirQueCaiba(', 'desfazerProvas('] },
  'modules/estoque/produtos-planilha.service.ts': { vezes: 1, porque: 'a importação só cria produto novo, que nasce sem a marca' },
  'modules/desperdicio/desperdicio.service.ts': { vezes: 1, porque: 'a perda só tira' },
  'modules/sobra-do-dia/doacao.service.ts': { vezes: 1, porque: 'a doação só tira' },
  'modules/vendas/vendas.service.ts': { vezes: 4, porque: 'a venda e a perda tiram; a venda cancelada devolve o que já tinha entrado' },
};

describe('destilado: toda porta do estoque confere a nota', () => {
  const quem = new Map<string, { vezes: number; texto: string }>();
  for (const arq of arquivos(SRC)) {
    const texto = semComentario(readFileSync(arq, 'utf8'));
    const vezes = (texto.match(GRAVA) ?? []).length;
    if (vezes) quem.set(relative(SRC, arq).replace(/\\/g, '/'), { vezes, texto });
  }

  it('nenhum lugar grava movimento de estoque fora da lista, e nenhum ganhou outra gravação sem passar por aqui', () => {
    expect(Object.fromEntries([...quem].map(([a, x]) => [a, x.vezes]))).toEqual(Object.fromEntries(Object.entries(PORTAS).map(([a, p]) => [a, p.vezes])));
  });

  it.each(Object.entries(PORTAS).filter(([, p]) => p.confere))('%s chama a trava', (arq, p) => {
    const texto = quem.get(arq)?.texto ?? '';
    for (const f of p.confere ?? []) expect({ f, chama: texto.includes(f) }).toEqual({ f, chama: true });
  });

  it('quem não chama a trava tem o motivo escrito', () => {
    for (const p of Object.values(PORTAS)) expect(!!p.confere?.length || !!p.porque).toBe(true);
  });
});

describe('destilado: o que falta na prova', () => {
  const inteira = { chave: '1', fotoLacre: 'a', fotoRotulo: 'b', lote: 'L 1', pessoas: ['p1', 'p2'] };

  it('na ordem em que a tela pede', () => {
    expect(faltaNaProva(inteira)).toEqual([]);
    expect(faltaNaProva({ chave: '1' })).toEqual(['lacre', 'rotulo', 'lote', 'pessoas']);
    expect(faltaNaProva({ ...inteira, lote: '   ' })).toEqual(['lote']);
  });
  it('a mesma foto não serve para o lacre e para o rótulo', () => expect(faltaNaProva({ ...inteira, fotoRotulo: 'a' })).toEqual(['rotulo']));
  it('a mesma pessoa duas vezes não são duas pessoas', () => {
    expect(faltaNaProva({ ...inteira, pessoas: ['p1', 'p1'] })).toEqual(['pessoas']);
    expect(faltaNaProva({ ...inteira, pessoas: ['p1'] })).toEqual(['pessoas']);
  });
});

describe('destilado: o acerto do saldo', () => {
  it('sobe até o que saiu, com a folga do ponto flutuante', () => {
    expect(cabeNoQueSaiu(2, 2)).toBe(true);
    expect(cabeNoQueSaiu(0.3, 0.1 + 0.2)).toBe(true);
    expect(cabeNoQueSaiu(2, 2.001)).toBe(false);
    expect(cabeNoQueSaiu(0, 1)).toBe(false);
  });
  it('sem contagem desde a marca, cabe o que a casa já tinha', () => expect(cabeNoQueSaiu(null, 40)).toBe(true));
});

describe('a pergunta "é destilado?" pelo nome', () => {
  it.each(['Gin London Dry 750 ml', 'Cachaça de cabeça', 'Vodka Premium', 'VODCA 1L', 'Uísque 12 anos', 'Whisky Escocês', 'Rum branco', 'Licor de cacau', 'Tequila prata', 'Aguardente composta'])(
    '%s: pergunta',
    (nome) => expect(nomeComCaraDeDestilado(nome)).toBe(true),
  );
  it.each([
    'Cerveja long neck', 'Vinho tinto seco', 'Saquê culinário', 'Vermute rosso', 'Água tônica', 'Copo de dose para cachaça', 'Molho de uísque', 'Bombom de licor', 'Bolo de rum',
    'Essência de rum', 'Caipirinha de cachaça', 'Gengibre', 'Original 600 ml', 'Licorice zero álcool', 'Gin sem álcool', '',
  ])('%s: não pergunta', (nome) => expect(nomeComCaraDeDestilado(nome)).toBe(false));
});

describe('a foto da prova é da própria empresa', () => {
  const t = '11111111-1111-4111-8111-111111111111';
  const outra = '22222222-2222-4222-8222-222222222222';
  const foto = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg';
  it('a da nuvem e a que ainda está no servidor da loja', () => {
    expect(ehFotoDaEmpresa(`https://armazem.exemplo/storage/v1/object/public/midia/${t}/${foto}`, t)).toBe(true);
    expect(ehFotoDaEmpresa(`https://regem.local:4000/api/v1/publico/midia/${t}/${foto}`, t)).toBe(true);
  });
  it.each([
    [`https://armazem.exemplo/midia/${outra}/${foto}`],
    [`https://armazem.exemplo/midia/${t}/${foto}?x=1`],
    [`https://armazem.exemplo/midia/${t}/nota.pdf`],
    [`https://quem@armazem.exemplo/midia/${t}/${foto}`],
    [`file:///midia/${t}/${foto}`],
    ['data:image/png;base64,AAAA'],
    [null],
    [42],
  ])('%s: não', (ref) => expect(ehFotoDaEmpresa(ref, t)).toBe(false));
});
