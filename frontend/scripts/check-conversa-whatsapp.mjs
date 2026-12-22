// A BUSCA E A MÍDIA DA CAIXA DE CONVERSAS DO WHATSAPP (22/12/2026 — o dono, no primeiro dia de produção da Mister Burguer só
// com o Regem: "o filtro não pega a pesquisa de um contato por número ou nome" e "mídias não estão aparecendo na conversa").
// Confere:
//   1) a busca da tela (`src/lib/busca-de-conversa.ts`): o NOME não casa mais todas as conversas (o filtro antigo comparava os
//      algarismos da busca — "" num nome — com o telefone), o número casa com parênteses, traço, o 55 e o 9º dígito, e o que vai
//      ao servidor (2 letras ou 3 algarismos, até 60 letras);
//   2) a MESMA régua nos dois lados (V74): a troca de acentos, os mínimos e o máximo são os do servidor
//      (`backend/src/modules/whatsapp/conversa-na-tela.ts`);
//   3) a mídia (`src/lib/midia-da-conversa.ts`): todo nome que o servidor manda no campo `midia` tem um jeito de aparecer na
//      conversa (nada de "[mídia]"), a localização vira o link do mapa, o arquivo vira bytes e o nome do arquivo baixado;
//   4) as telas usam isso: Delivery › WhatsApp (sem o filtro antigo, com a busca no servidor), a conversa do caso no Atendimento
//      (a conversa pelo número em todo o histórico), a Central (o número com sinais) e o repasse do servidor da loja leva a busca.
// Uso: npm run check:conversa-whatsapp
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
const tmp = mkdtempSync(join(tmpdir(), 'check-conversa-whatsapp-'));

const transpilar = (texto) =>
  ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

const servidor = doServidor('modules', 'whatsapp', 'conversa-na-tela.ts');
/** O texto de uma constante de texto exportada do servidor. */
const textoDoServidor = (nome) => {
  const m = servidor.match(new RegExp(`export const ${nome}\\s*=\\s*'([^']*)'`));
  assert.ok(m, `o servidor não tem mais a constante ${nome}`);
  return m[1];
};
/** O número de uma constante do servidor (exportada ou não). */
const numeroDoServidor = (nome) => {
  const m = servidor.match(new RegExp(`const ${nome}\\s*=\\s*(\\d+)\\s*;`));
  assert.ok(m, `o servidor não tem mais a constante ${nome}`);
  return Number(m[1]);
};

try {
  writeFileSync(join(tmp, 'busca.mjs'), transpilar(ler('lib', 'busca-de-conversa.ts')));
  writeFileSync(join(tmp, 'midia.mjs'), transpilar(ler('lib', 'midia-da-conversa.ts')));
  const B = await import(pathToFileURL(join(tmp, 'busca.mjs')).href);
  const M = await import(pathToFileURL(join(tmp, 'midia.mjs')).href);

  const joao = { nome: 'João Paulo', telefone: '5521987654321' };
  const maria = { nome: 'MÁRIA Conceição', telefone: '5521912345678' };
  const semNome = { nome: null, telefone: '552133334444' };

  caso('o NOME não casa mais todas as conversas (o defeito de 22/12: "" está dentro de todo telefone)', () => {
    assert.equal(B.casaNaLista(joao, 'Maria'), false);
    assert.equal(B.casaNaLista(semNome, 'Maria'), false);
    assert.equal(B.casaNaLista(maria, 'Maria'), true);
    assert.equal(B.casaNaLista(maria, 'conceicao'), true); // sem acento dos dois lados
    assert.equal(B.casaNaLista(joao, 'JOÃO'), true);
    assert.equal(B.casaNaLista(joao, 'joao p'), true);
    assert.equal(B.casaNaLista(joao, 'j'), true); // uma letra filtra a lista que a tela já tem
    assert.equal(B.casaNaLista(maria, 'j'), false);
  });

  caso('o NÚMERO casa com sinais, sem o 55 e sem o 9º dígito; busca vazia mostra todas', () => {
    assert.equal(B.casaNaLista(joao, '(21) 98765-4321'), true);
    assert.equal(B.casaNaLista(joao, '+55 21 98765-4321'), true);
    assert.equal(B.casaNaLista(joao, '2187654321'), true); // sem o 9: os 8 últimos
    assert.equal(B.casaNaLista(joao, '98765'), true);
    assert.equal(B.casaNaLista(maria, '98765'), false);
    assert.equal(B.casaNaLista(semNome, '(21) 3333'), true);
    assert.equal(B.casaNaLista({ nome: 'Sem telefone', telefone: '' }, '98765'), false);
    assert.equal(B.casaNaLista(joao, ''), true);
    assert.equal(B.casaNaLista(joao, '   '), true);
    assert.equal(B.casaNaLista(joao, '(+'), true); // só sinais: nada a filtrar ainda
  });

  caso('o que vai ao servidor: 2 letras ou 3 algarismos, até 60 letras', () => {
    assert.equal(B.buscaParaOServidor(''), null);
    assert.equal(B.buscaParaOServidor('a'), null);
    assert.equal(B.buscaParaOServidor('  Jo  '), 'Jo');
    assert.equal(B.buscaParaOServidor('J%'), null); // o curinga não conta como letra
    assert.equal(B.buscaParaOServidor('12'), null);
    assert.equal(B.buscaParaOServidor('(21) 9'), '(21) 9');
    assert.equal(B.buscaParaOServidor('x'.repeat(60)), 'x'.repeat(60));
    assert.equal(B.buscaParaOServidor('x'.repeat(61)), null);
  });

  caso('a Central: os algarismos da busca que é número, e o telefone que casa com eles', () => {
    assert.equal(B.algarismosDaBusca('(21) 98765-4321'), '21987654321');
    assert.equal(B.algarismosDaBusca('Maria 21'), '');
    assert.equal(B.algarismosDaBusca('12'), '');
    assert.equal(B.casaPeloNumero('5521987654321', '21987654321'), true);
    assert.equal(B.casaPeloNumero('5521987654321', '2187654321'), true);
    assert.equal(B.casaPeloNumero('5521912345678', '21987654321'), false);
    assert.equal(B.casaPeloNumero('5521987654321', ''), false);
  });

  caso('a lista da busca junta a que a tela tem e a do servidor, sem repetir, da mais recente para a mais antiga', () => {
    const chave = (c) => c.telefone;
    const r = B.juntarConversas(
      [{ telefone: '1', timestamp: 50 }],
      [{ telefone: '1', timestamp: 50, de: 'servidor' }, { telefone: '2', timestamp: 90 }, { telefone: '3', timestamp: 10 }],
      chave,
    );
    assert.deepEqual(r.map((c) => c.telefone), ['2', '1', '3']);
    assert.equal(r.find((c) => c.telefone === '1').de, undefined); // a da tela vence (a mesma conversa)
  });

  caso('V74: a troca de acentos, os mínimos e o máximo são os do servidor', () => {
    assert.equal(B.ACENTOS, textoDoServidor('ACENTOS'));
    assert.equal(B.SEM_ACENTOS, textoDoServidor('SEM_ACENTOS'));
    assert.equal(B.ACENTOS.length, B.SEM_ACENTOS.length);
    assert.equal(B.BUSCA_MAX, numeroDoServidor('BUSCA_MAX'));
    assert.equal(B.LETRAS_MIN, numeroDoServidor('LETRAS_MIN'));
    assert.equal(B.DIGITOS_MIN, numeroDoServidor('DIGITOS_MIN'));
    // o servidor tira os acentos com o `translate` do banco pela MESMA lista
    assert.match(servidor, /translate\(coalesce\(\(\$\{expr\}\)::text, ''\), \$\{ACENTOS\}, \$\{SEM_ACENTOS\}\)/);
    assert.equal(B.semAcento('ÁÉÍÓÚÇÃÕ áéíóúçãõ'), 'aeioucao aeioucao');
  });

  caso('V74: todo nome de mídia do servidor tem um jeito de aparecer na conversa (nada de "[mídia]")', () => {
    const lista = servidor.match(/export const MIDIAS_DA_TELA = \[([^\]]*)\]/);
    assert.ok(lista, 'o servidor não tem mais o MIDIAS_DA_TELA');
    const doServidorNomes = [...lista[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
    assert.deepEqual([...M.MIDIAS_QUE_A_CONVERSA_MOSTRA].sort(), doServidorNomes);
    const mapa = servidor.match(/export const MIDIA_NA_TELA[^=]*=\s*\{([^}]*)\}/);
    assert.ok(mapa, 'o servidor não tem mais o MIDIA_NA_TELA');
    for (const [, nome] of mapa[1].matchAll(/:\s*'([^']+)'/g)) assert.ok(doServidorNomes.includes(nome), `o servidor manda "${nome}" fora do MIDIAS_DA_TELA`);
    const comp = ler('components', 'whatsapp', 'midia-msg.tsx');
    assert.doesNotMatch(comp, /\?\? '\[mídia\]'/, 'a conversa voltou a mostrar "[mídia]" para o tipo que não conhece');
    assert.match(comp, /AVISO_DA_MIDIA\[m\.midia\] \?\? AVISO_DA_MIDIA\.outro/);
    // o áudio toca, o vídeo passa e o documento baixa (antes, só o rótulo)
    assert.match(comp, /<audio controls/);
    assert.match(comp, /<video controls/);
    assert.match(comp, /link\.download = nomeParaBaixar\(/);
  });

  caso('a mensagem que a Meta não repassa diz o que fazer, sem prometer o que a doc da Meta não diz', () => {
    const t = M.AVISO_DA_MIDIA.nao_suportada;
    assert.match(t, /não repassou/);
    assert.match(t, /celular da loja/);
    assert.doesNotMatch(t, /visualização única/i);
  });

  caso('a localização vira o link do mapa; a da loja mostra o nome e o endereço', () => {
    assert.deepEqual(M.localizacaoDe('[localização] -22.9068,-43.1729'), { lat: -22.9068, lng: -43.1729 });
    assert.equal(M.localizacaoDe('[localização] Mister Burguer · Rua A, 10'), null);
    assert.equal(M.localizacaoDe('[localização] 95,10'), null);
    assert.equal(M.linkDoMapa({ lat: -22.9, lng: -43.1 }), 'https://www.openstreetmap.org/?mlat=-22.9&mlon=-43.1#map=17/-22.9/-43.1');
    assert.equal(M.textoDaLocalizacao('[localização] Mister Burguer · Rua A, 10'), 'Mister Burguer · Rua A, 10');
  });

  caso('o arquivo do servidor vira bytes (a política de conteúdo não deixa ler data: pelo fetch) e o nome do baixado', () => {
    const b = M.bytesDoDataUrl('data:application/pdf;base64,JVBERi0=');
    assert.equal(b.mime, 'application/pdf');
    assert.deepEqual([...b.bytes], [0x25, 0x50, 0x44, 0x46, 0x2d]);
    assert.equal(M.bytesDoDataUrl('data:text/plain,oi'), null); // sem base64
    assert.equal(M.bytesDoDataUrl('https://exemplo'), null);
    assert.equal(M.bytesDoDataUrl('data:audio/ogg;base64,@@@'), null);
    assert.equal(M.nomeParaBaixar('application/pdf', 'wamid.HBgM123456789ABC', 'documento'), 'documento-whatsapp-123456789ABC.pdf');
    assert.equal(M.nomeParaBaixar('application/octet-stream', 'x', 'documento'), 'documento-whatsapp-x.bin');
    assert.equal(M.nomeParaBaixar('audio/ogg', '', 'audio'), 'audio-whatsapp-arquivo.ogg');
  });

  caso('as telas: Delivery › WhatsApp sem o filtro antigo e com a busca no servidor; o caso pelo número; a Central', () => {
    const pagina = ler('app', 'whatsapp', 'page.tsx');
    assert.doesNotMatch(pagina, /\.includes\(v\.replace\(\/\\D\/g, ''\)\)/, 'o filtro antigo (o nome casava todas) voltou');
    assert.match(pagina, /casaNaLista\(c, busca\)/);
    assert.match(pagina, /const de = buscaNoServidor;/);
    assert.match(pagina, /api\s*\.whatsappConversas\(de, \{ signal: ctrl\.signal \}\)/);
    assert.match(pagina, /ctrl\.abort\(\)/); // só a resposta da busca de agora (V64)…
    assert.match(pagina, /resultadoBusca\.de === buscaNoServidor/); // …e a guardada vale só para o texto a que responde
    assert.match(pagina, /Buscando em todo o histórico…/);
    assert.match(pagina, /Não consegui buscar no histórico/); // a falha separada do vazio (V37)
    const doCaso = ler('components', 'atendimento', 'conversa-do-caso.tsx');
    assert.match(doCaso, /\.whatsappConversas\(numero\)/);
    const central = ler('app', 'atendimento', 'page.tsx');
    assert.equal((central.match(/casaPeloNumero\(c\.telefone, qd\)/g) ?? []).length, 2);
    const api = ler('lib', 'api.ts');
    assert.match(api, /whatsappConversas: \(busca\?: string, init\?: RequestInit\) =>/);
  });

  caso('o servidor da loja repassa a busca à nuvem e espera a mídia com o prazo dela', () => {
    const caixa = doServidor('modules', 'whatsapp', 'whatsapp-caixa.controller.ts');
    assert.match(caixa, /caminho: 'conversas', query: \{ busca \}/);
    assert.match(caixa, /caminho: 'midia', query: \{ id, jid, fromMe \}, prazoMs: PRAZO_DO_REPASSE_DA_MIDIA_MS/);
    const daLoja = doServidor('modules', 'whatsapp', 'whatsapp-da-loja.controller.ts');
    assert.match(daLoja, /conversas\(@SyncCtx\(\) ctx: SyncCtxData, @Query\('busca'\) busca\?: string\)/);
  });

  console.log(`\ncheck:conversa-whatsapp — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
