import { Controller, Module, Post, UploadedFile, UseInterceptors, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FileInterceptor } from '@nestjs/platform-express';
import { readFileSync, readdirSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { ENVIO_DO_PAPEL, nomeDoArquivoDoPapel } from '../modules/vencimentos/arquivo-do-papel';

// TODO ENVIO DE ARQUIVO LÊ O NOME EM UTF-8 (ERR-1973). O navegador manda o nome do arquivo em UTF-8 sem dizer a codificação, e o multer,
// sem `defParamCharset`, o lê como latin1: "contrato de adesão.pdf" ficava gravado "contrato de adesÃ£o.pdf", e a planilha com acento
// no nome perdia o que o nome dela dizia. Aqui a primeira prova é pela porta, com os bytes que o navegador manda; a segunda lê o
// código e reprova o envio novo que nascer sem a opção.

const NOME = 'contrato de adesão — ação nº 2.pdf';

@Controller()
class Portas {
  @Post('papel')
  @UseInterceptors(...ENVIO_DO_PAPEL)
  papel(@UploadedFile() arquivo: { originalname: string }) {
    return { nome: arquivo.originalname, gravado: nomeDoArquivoDoPapel(arquivo.originalname, 'application/pdf') };
  }

  @Post('sem-a-opcao')
  @UseInterceptors(FileInterceptor('arquivo'))
  semAOpcao(@UploadedFile() arquivo: { originalname: string }) {
    return { nome: arquivo.originalname };
  }
}

@Module({ controllers: [Portas] })
class SoAsPortas {}

/** O envio como o navegador faz: o nome em UTF-8, entre aspas, sem dizer a codificação. */
function enviar(porta: number, caminho: string): Promise<{ status: number; corpo: { nome: string; gravado?: string } }> {
  const limite = '----regem';
  const corpo = Buffer.concat([
    Buffer.from(`--${limite}\r\nContent-Disposition: form-data; name="arquivo"; filename="${NOME}"\r\nContent-Type: application/pdf\r\n\r\n`, 'utf8'),
    Buffer.from('%PDF-1.4\n%%EOF'),
    Buffer.from(`\r\n--${limite}--\r\n`),
  ]);
  return new Promise((ok, falhou) => {
    const r = request(
      { host: '127.0.0.1', port: porta, path: caminho, method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${limite}`, 'content-length': corpo.length } },
      (res) => {
        const partes: Buffer[] = [];
        res.on('data', (b: Buffer) => partes.push(b));
        res.on('end', () => ok({ status: res.statusCode ?? 0, corpo: JSON.parse(Buffer.concat(partes).toString('utf8')) }));
      },
    );
    r.on('error', falhou);
    r.end(corpo);
  });
}

describe('o nome do arquivo enviado', () => {
  let app: INestApplication;
  let porta = 0;
  beforeAll(async () => {
    app = await NestFactory.create(SoAsPortas, { logger: false });
    await app.listen(0, '127.0.0.1');
    porta = (app.getHttpServer().address() as AddressInfo).port;
  });
  afterAll(() => app?.close());

  it('chega com o acento, como a pessoa o escreveu, e é assim que fica gravado', async () => {
    const r = await enviar(porta, '/papel');
    expect(r).toEqual({ status: 201, corpo: { nome: NOME, gravado: NOME } });
  });

  it('sem a opção, o multer ainda lê o nome na codificação errada: é por isso que ela existe', async () => {
    const r = await enviar(porta, '/sem-a-opcao');
    expect(r.corpo.nome).toContain('adesÃ£o');
  });
});

describe('todo envio de arquivo do backend', () => {
  const SRC = join(__dirname, '..');
  const arquivos = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
      const p = join(dir, d.name);
      if (d.isDirectory()) return arquivos(p);
      return d.name.endsWith('.ts') && !d.name.endsWith('spec.ts') ? [p] : [];
    });
  /** Do "(" ao ")" que o fecha. */
  const chamadaDe = (t: string, abre: number): string => {
    let n = 0;
    for (let i = abre; i < t.length; i++) {
      if (t[i] === '(') n++;
      else if (t[i] === ')' && --n === 0) return t.slice(abre, i + 1);
    }
    return t.slice(abre);
  };

  it('diz que o nome vem em UTF-8', () => {
    const envios: string[] = [];
    const semAOpcao: string[] = [];
    for (const arq of arquivos(SRC)) {
      const t = readFileSync(arq, 'utf8');
      for (const m of t.matchAll(/\b(?:File|Files|FileFields|AnyFiles)Interceptor\(/g)) {
        const chamada = chamadaDe(t, m.index + m[0].length - 1);
        const onde = `${relative(SRC, arq).replace(/\\/g, '/')}: ${chamada.replace(/\s+/g, ' ').slice(0, 80)}`;
        envios.push(onde);
        // As opções podem estar numa constante do mesmo arquivo (`NO_ENVIO`).
        const constante = /,\s*([A-Z][A-Z0-9_]+)\s*\)$/.exec(chamada)?.[1];
        const opcoes = constante ? (new RegExp(`const ${constante} = \\{[^;]*;`).exec(t)?.[0] ?? '') : chamada;
        if (!opcoes.includes("defParamCharset: 'utf8'")) semAOpcao.push(onde);
      }
    }
    expect(envios.length).toBeGreaterThan(12);
    expect({ semAOpcao, comoResolver: semAOpcao.length ? "Ponha `defParamCharset: 'utf8'` nas opções do envio: sem ela, o nome com acento chega torto." : '' }).toEqual({ semAOpcao: [], comoResolver: '' });
  });
});
