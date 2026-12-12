// MANDAR FOTO AO CLIENTE NA TELA (Fase 2 do protótipo `mockups/regem-foto-na-conversa.html`, aprovado pelo dono em 11/12/2026
// com as recomendadas, FC-1 a FC-7). Confere:
//   1) as regras de `src/lib/foto-para-mandar.ts`: a medida reduzida (FC-2: lado maior até 1600 px, proporção mantida, foto
//      menor fica como está), o que é foto (tipo ou extensão), o tamanho escrito, os avisos e o motivo do erro — a recusa diz
//      o motivo do servidor; a resposta que não veio (rede, 502/503/504) é INCERTA e nunca diz "nada foi mandado" (V142);
//   2) a MESMA forma nos dois lados (V74): a rota e os campos que a tela manda (`numero`, `foto`, `legenda`) são os do
//      `EnviarFotoDto` do servidor, o limite da legenda é o mesmo, e a frase "não deu para confirmar" é a mesma;
//   3) as duas telas usam o 📎 (FC-1): Delivery › WhatsApp e a conversa do caso no Atendimento, com colar e arrastar, e a
//      régua de fora da janela é a do aviso acima do campo (`foraDaJanela`/`semJanela`).
// Uso: npm run check:foto-para-mandar
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const src = join(aqui, '..', 'src');
const backend = join(aqui, '..', '..', 'backend', 'src');
const ler = (...p) => readFileSync(join(src, ...p), 'utf8');
const doServidor = (...p) => readFileSync(join(backend, ...p), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'check-foto-para-mandar-'));

const transpilar = (texto) =>
  ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

/** O texto de uma constante exportada do servidor (`export const NOME = '…';`, numa ou em duas linhas). */
const constanteDoServidor = (texto, nome) => {
  const m = texto.match(new RegExp(`export const ${nome}\\s*=\\s*'([^']*)'`));
  assert.ok(m, `o servidor não tem mais a constante ${nome}`);
  return m[1];
};

try {
  writeFileSync(join(tmp, 'foto-para-mandar.mjs'), transpilar(ler('lib', 'foto-para-mandar.ts')));
  const F = await import(pathToFileURL(join(tmp, 'foto-para-mandar.mjs')).href);

  caso('FC-2: o lado maior vai a 1600 px com a proporção mantida; a foto menor fica como está', () => {
    assert.equal(F.LADO_MAXIMO_DA_FOTO, 1600);
    assert.deepEqual(F.medidaReduzida(4032, 3024), { largura: 1600, altura: 1200 }); // a foto do celular deitada
    assert.deepEqual(F.medidaReduzida(3024, 4032), { largura: 1200, altura: 1600 }); // em pé
    assert.deepEqual(F.medidaReduzida(1600, 900), { largura: 1600, altura: 900 }); // já no limite
    assert.deepEqual(F.medidaReduzida(800, 600), { largura: 800, altura: 600 }); // menor: nunca aumenta
    assert.deepEqual(F.medidaReduzida(10000, 10), { largura: 1600, altura: 2 }); // faixa fina
    assert.deepEqual(F.medidaReduzida(20000, 1), { largura: 1600, altura: 1 }); // nunca zero
    assert.deepEqual(F.medidaReduzida(0, 0), { largura: 1, altura: 1 }); // medida que não veio
    assert.deepEqual(F.medidaReduzida(NaN, 500), { largura: 1, altura: 500 });
  });

  caso('é foto pelo tipo; sem tipo, pela extensão (a foto do celular)', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'IMAGE/JPEG'])
      assert.equal(F.pareceFoto({ type, name: 'x.bin' }), true, type);
    for (const type of ['application/pdf', 'image/gif', 'image/svg+xml', 'video/mp4', 'text/plain'])
      assert.equal(F.pareceFoto({ type, name: 'foto.jpg' }), false, `${type}: o tipo vence a extensão`);
    for (const name of ['IMG_0001.HEIC', 'foto.jpg', 'foto.JPEG', 'print.png', 'a.webp', 'b.heif'])
      assert.equal(F.pareceFoto({ type: '', name }), true, name);
    for (const name of ['cardapio.pdf', 'foto.jpg.exe', 'semextensao', ''])
      assert.equal(F.pareceFoto({ type: '', name }), false, name);
    assert.equal(F.pareceFoto(null), false);
    assert.equal(F.pareceFoto(undefined), false);
  });

  caso('o tamanho escrito e a frase da prévia', () => {
    assert.equal(F.tamanhoLegivel(412 * 1024), '412 KB');
    assert.equal(F.tamanhoLegivel(300), '1 KB'); // nunca "0 KB"
    assert.equal(F.tamanhoLegivel(0), '1 KB');
    assert.equal(F.tamanhoLegivel(1.25 * 1024 * 1024), '1,3 MB');
    assert.equal(F.tamanhoLegivel(1024 * 1024), '1,0 MB');
    assert.equal(
      F.fraseDoTamanho(1600, 1200, 412 * 1024),
      'Vai como JPG de 1600 px (412 KB). A foto original fica só no computador.',
    );
    assert.match(F.fraseDoTamanho(1200, 1600, 100 * 1024), /JPG de 1600 px/);
  });

  caso('os avisos: arquivo que não é foto (com o nome) e fora da janela (com quem está na conversa)', () => {
    const naoE = F.avisoDeNaoEFoto('cardapio.pdf');
    assert.match(naoE, /^Este arquivo não é uma foto \(cardapio\.pdf\)\./);
    assert.match(naoE, /"Enviar cardápio" em Delivery › WhatsApp/);
    assert.match(F.avisoDeNaoEFoto(''), /^Este arquivo não é uma foto\. /);
    const janela = F.avisoDaJanelaDaFoto('Marina S.');
    assert.match(janela, /^Marina S\. não escreve há mais de 24 horas\./);
    assert.match(janela, /regra da Meta/);
    assert.match(F.avisoDaJanelaDaFoto('  '), /^O cliente não escreve/);
    assert.match(F.DICA_DE_COLAR, /Ctrl\+V/);
  });

  caso('o motivo do erro: a recusa diz o motivo do servidor; sem resposta = incerta, nunca "nada foi mandado" (V142)', () => {
    const recusa = F.motivoDoEnvioDaFoto({ status: 400, message: 'A Meta não aceitou a foto agora. Nada foi mandado. Tente de novo em instantes.' });
    assert.deepEqual(recusa, { texto: 'A Meta não aceitou a foto agora. Nada foi mandado. Tente de novo em instantes.', incerta: false });
    assert.equal(F.motivoDoEnvioDaFoto({ status: 429, message: 'Muitas chamadas.' }).incerta, false);
    assert.equal(F.motivoDoEnvioDaFoto({ status: 400, message: '' }).texto, 'A foto não foi mandada. Tente de novo.');
    for (const e of [{ status: 0, message: 'Sem conexão com o servidor.' }, { status: 502 }, { status: 503, message: 'x' }, { status: 504 }, {}, null, new Error('falhou')]) {
      const m = F.motivoDoEnvioDaFoto(e);
      assert.equal(m.incerta, true, JSON.stringify(e));
      assert.equal(m.texto, F.FOTO_SEM_CONFIRMACAO);
      assert.doesNotMatch(m.texto, /nada foi mandado/i);
    }
  });

  caso('V74: a rota e os campos que a tela manda são os do servidor; a legenda e a frase incerta são as mesmas', () => {
    const api = ler('lib', 'api.ts');
    const chamada = api.match(/whatsappEnviarFoto:[^\n]*\n[^\n]*/);
    assert.ok(chamada, 'api.ts não tem mais whatsappEnviarFoto');
    assert.match(chamada[0], /req\('\/whatsapp\/enviar-foto', \{ method: 'POST'/);
    assert.match(chamada[0], /\{ numero, foto, \.\.\.\(legenda \? \{ legenda \} : \{\}\) \}/);

    const dto = doServidor('modules', 'whatsapp', 'foto-para-mandar.ts');
    const corpo = dto.slice(dto.indexOf('export class EnviarFotoDto'), dto.indexOf('}', dto.indexOf('legenda?: string')) + 1);
    for (const campo of ['numero?: string', 'foto!: string', 'legenda?: string']) assert.ok(corpo.includes(campo), `o DTO não tem ${campo}`);
    assert.match(dto, /export const MAX_LEGENDA_DA_FOTO = 1024;/);
    assert.equal(F.MAX_LEGENDA_DA_FOTO, 1024);
    assert.equal(constanteDoServidor(dto, 'FOTO_SEM_CONFIRMACAO'), F.FOTO_SEM_CONFIRMACAO);

    const caixa = doServidor('modules', 'whatsapp', 'whatsapp-caixa.controller.ts');
    assert.match(caixa, /@Controller\('whatsapp'\)/);
    assert.match(caixa, /@Post\('enviar-foto'\)/);
    assert.match(caixa, /@Body\(\) dto: EnviarFotoDto/);
    // O servidor confere a janela e o tipo pelos bytes de novo (a tela não é a única porta).
    const cloud = doServidor('modules', 'whatsapp', 'whatsapp-cloud.service.ts');
    assert.match(cloud, /clienteEscreveuNasUltimas24h/);
    assert.match(cloud, /FOTO_FORA_DA_JANELA/);
  });

  caso('FC-1: o 📎 em Delivery › WhatsApp e na conversa do caso, com colar e arrastar e a régua do aviso de 24 h', () => {
    const pagina = ler('app', 'whatsapp', 'page.tsx');
    assert.match(pagina, /<MandarFoto\s/);
    assert.match(pagina, /foraDaJanela=\{semJanela\}/);
    assert.match(pagina, /onPaste=\{soltarFoto\.onPaste\}/);
    assert.match(pagina, /onDrop=\{sel \? soltarFoto\.onDrop : undefined\}/);
    const casoTela = ler('components', 'atendimento', 'conversa-do-caso.tsx');
    assert.match(casoTela, /<MandarFoto\s/);
    assert.match(casoTela, /foraDaJanela=\{!!msgs && foraDaJanela\(janela, msgs\)\}/);
    assert.match(casoTela, /onPaste=\{soltarFoto\.onPaste\}/);
    assert.match(casoTela, /onDrop=\{erro \? undefined : soltarFoto\.onDrop\}/);
    // O componente bloqueia o "Mandar" fora da janela e reduz antes de mandar (nunca a original).
    const comp = ler('components', 'whatsapp', 'mandar-foto.tsx');
    assert.match(comp, /const podeMandar = !!foto && !mandando && !foraDaJanela;/);
    assert.match(comp, /api\.whatsappEnviarFoto\(numero, foto\.dataUrl,/);
    assert.match(comp, /tela\.toBlob\(ok, 'image\/jpeg', QUALIDADE_DA_FOTO\)/);
  });

  console.log(`\ncheck:foto-para-mandar — ${n} conferências passaram.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
