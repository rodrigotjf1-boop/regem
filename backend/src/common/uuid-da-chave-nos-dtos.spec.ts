import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { uuidDeChave } from './id-deterministico';
import { CreateTituloDto } from '../modules/financeiro/dto/create-titulo.dto';
import { CreateItemDto } from '../modules/estoque/dto/create-item.dto';
import { CreateCompraListaDto } from '../modules/compras/dto/create-compra-lista.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ERR-1015 (rodada 8 do Financeiro, 30/11/2026): o id que nasce por `uuidDeChave` (md5 em 32 hex, sem os bits de versão e
// variante) é recusado pelo `@IsUUID()` ESTRITO do class-validator 0.14 / validator 13.15 — versão 1–8 e variante 8/9/a/b — em
// ~7 de cada 8 casos: 400 "... must be a UUID" para o fornecedor, a categoria, a forma de pagamento, o título criados com a chave da
// tela. Os ids determinísticos não mudam (outros caminhos os acham pela chave): todo `@IsUUID` de DTO usa `'loose'` (o formato
// 8-4-4-4-12 em hexadecimal, o do uuid do Postgres). Esta spec reprova a forma estrita de volta e prova pelo MESMO pipe da API (V100).

const RAIZ = join(__dirname, '..');
const arquivosTs = (dir: string): string[] =>
  readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return arquivosTs(caminho);
    return /\.ts$/.test(nome) && !/\.spec\.ts$|teste-spec\.ts$/.test(nome) ? [caminho] : [];
  });

/** Tira os comentários (de linha e de bloco) — a regra vale para o código, não para a história contada nele. */
const semComentarios = (texto: string) => texto.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

/** As formas que recusam o id da chave: `@IsUUID()` / `IsUUID(undefined)` / qualquer versão que não seja `'loose'`; `isUUID(x)` /
 * `isUUID(x, 4)` do class-validator; e o `ParseUUIDPipe` do Nest com versão (o padrão dele, `'all'`, já é o formato solto). */
const FORMAS_ESTRITAS: { nome: string; re: RegExp }[] = [
  // O espaço fica DENTRO do lookahead: com `\s*(?!…)` fora, a regex volta atrás no espaço e o "'loose'" escapa da conferência.
  { nome: '@IsUUID sem \'loose\'', re: /\bIsUUID\((?!\s*['"]loose['"])/g },
  { nome: 'isUUID(x) sem \'loose\'', re: /\bisUUID\(\s*[^,()]+(?:\)|,(?!\s*['"]loose['"]))/g },
  { nome: 'ParseUUIDPipe com versão', re: /\bParseUUIDPipe\(\s*\{[^}]*version\s*:(?!\s*['"]all['"])/g },
];

describe('ERR-1015: o id da chave (`uuidDeChave`) passa em todo DTO', () => {
  it('nenhum DTO, controlador ou serviço usa a forma ESTRITA do uuid (só `\'loose\'`)', () => {
    const achados: string[] = [];
    for (const arq of arquivosTs(RAIZ)) {
      const codigo = semComentarios(readFileSync(arq, 'utf8'));
      for (const f of FORMAS_ESTRITAS)
        for (const m of codigo.matchAll(f.re)) {
          const linha = codigo.slice(0, m.index).split('\n').length;
          achados.push(`${relative(RAIZ, arq).replace(/\\/g, '/')}:${linha} — ${f.nome}`);
        }
    }
    expect(achados).toEqual([]);
  });

  it('a trava pega as formas estritas (e deixa passar as soltas)', () => {
    const pega = (texto: string) => FORMAS_ESTRITAS.some((f) => new RegExp(f.re.source).test(semComentarios(texto)));
    for (const estrita of ['@IsUUID()', "@IsUUID('4')", "@IsUUID('all', { each: true })", '@IsUUID(undefined, { each: true })', 'isUUID(id)', 'isUUID(id, 4)', "new ParseUUIDPipe({ version: '4' })"])
      expect([estrita, pega(estrita)]).toEqual([estrita, true]);
    for (const solta of ["@IsUUID('loose')", "@IsUUID( 'loose' )", "@IsUUID('loose', { each: true })", "isUUID(id, 'loose')", 'new ParseUUIDPipe()', "new ParseUUIDPipe({ version: 'all' })", '// o @IsUUID() antigo recusava'])
      expect([solta, pega(solta)]).toEqual([solta, false]);
  });

  describe('pelo MESMO pipe da API (main.ts: whitelist + transform — V100)', () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const pelaApi = (metatype: any, corpo: any) => pipe.transform(corpo, { type: 'body', metatype, data: '' });
    /** Um id de `uuidDeChave` que a forma estrita RECUSA (a chave muda até achar — ~7 de cada 8 servem). */
    const idDaChaveRecusadoPeloEstrito = (prefixo: string) => {
      for (let i = 0; i < 100; i++) {
        const id = uuidDeChave(prefixo, '00000000-0000-4000-8000-000000000001', `chave-${i}`);
        if (!isUUID(id) && isUUID(id, 'loose')) return id;
      }
      throw new Error('nenhum id recusado pelo estrito em 100 chaves');
    };
    const mensagens = async (p: Promise<unknown>) => {
      try {
        await p;
        return [];
      } catch (e) {
        if (!(e instanceof BadRequestException)) throw e;
        return ([] as string[]).concat((e.getResponse() as any).message ?? []);
      }
    };

    it('o fornecedor criado com a chave da tela vai na conta a pagar (Financeiro)', async () => {
      const fornecedorId = idDaChaveRecusadoPeloEstrito('fornecedor');
      expect(await mensagens(pelaApi(CreateTituloDto, { descricao: 'Conta de luz', valor: 120, fornecedorId }))).toEqual([]);
      expect(await pelaApi(CreateTituloDto, { descricao: 'Conta de luz', valor: 120, fornecedorId })).toMatchObject({ fornecedorId });
    });

    it('a categoria e o fornecedor criados com a chave vão no produto do estoque (Estoque)', async () => {
      const categoriaItemId = idDaChaveRecusadoPeloEstrito('categoria-item');
      const fornecedorId = idDaChaveRecusadoPeloEstrito('fornecedor');
      const corpo = { nome: 'Pão de hambúrguer', categoriaItemId, fornecedorId, fornecedorIds: [fornecedorId] };
      expect(await mensagens(pelaApi(CreateItemDto, corpo))).toEqual([]);
      expect(await pelaApi(CreateItemDto, corpo)).toMatchObject({ categoriaItemId, fornecedorId, fornecedorIds: [fornecedorId] });
    });

    it('o fornecedor da chave na lista de compras, com o item (Compras)', async () => {
      const fornecedorId = idDaChaveRecusadoPeloEstrito('fornecedor');
      const itemId = idDaChaveRecusadoPeloEstrito('item');
      const corpo = { nome: 'Compra da semana', fornecedorId, itens: [{ itemId, quantidade: 2 }] };
      expect(await mensagens(pelaApi(CreateCompraListaDto, corpo))).toEqual([]);
      expect(await pelaApi(CreateCompraListaDto, corpo)).toMatchObject({ fornecedorId, itens: [{ itemId, quantidade: 2 }] });
    });

    it('o que não tem o formato de uuid continua recusado (o solto não é "qualquer texto")', async () => {
      for (const ruim of ['abc', '1234', 'zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz', "x'; drop table fornecedor; --"])
        expect((await mensagens(pelaApi(CreateTituloDto, { descricao: 'Conta', valor: 10, fornecedorId: ruim }))).join(' ')).toMatch(/fornecedorId must be a UUID/);
    });
  });
});
