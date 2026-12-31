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
//   5) a bolinha da conversa (26/12/2026, a tela do dono com "�"): o nome só de emoji mostra o emoji inteiro, e o nome sem nada que
//      se veja cai no telefone.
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
    assert.equal(B.casaNaLista(joao, '2187654321'), true); // sem o 9, com o DDD: o mesmo número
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

  caso('revisão de 22/12: com o DDD (10 algarismos ou mais), nunca os 8 últimos — outro DDD com o mesmo final não casa', () => {
    const outroDdd = { nome: 'Outra pessoa', telefone: '5511987654321' };
    assert.equal(B.casaNaLista(outroDdd, '(21) 98765-4321'), false);
    assert.equal(B.casaNaLista(outroDdd, '21 8765-4321'), false);
    assert.equal(B.casaNaLista(outroDdd, '+55 21 98765-4321'), false);
    assert.equal(B.casaNaLista(outroDdd, '8765-4321'), true); // sem o DDD: os 8 últimos (as duas aparecem)
    assert.equal(B.casaNaLista(joao, '8765-4321'), true);
    assert.equal(B.casaNaLista({ telefone: '552187654321' }, '98765-4321'), true); // a conversa sem o 9, a busca com ele
    assert.equal(B.casaPeloNumero('5511987654321', '21987654321'), false);
    assert.equal(B.casaPeloNumero('552187654321', '21987654321'), true); // o mesmo número sem o 9º dígito
    // o mesmo número para ESCOLHER a conversa (o caso do Atendimento, o ?numero= da caixa)
    assert.equal(B.mesmoTelefone('5521987654321', '21987654321'), true);
    assert.equal(B.mesmoTelefone('552187654321', '(21) 98765-4321'), true);
    assert.equal(B.mesmoTelefone('5511987654321', '5521987654321'), false);
    assert.equal(B.mesmoTelefone('552133334444', '2133334444'), true); // o fixo com e sem o 55
    assert.equal(B.mesmoTelefone('2133334444', '21933334444'), false); // o fixo nunca ganha o 9
    assert.equal(B.mesmoTelefone('', ''), false);
    assert.equal(B.mesmoTelefone(null, undefined), false);
  });

  caso('V74: a chave do telefone e os "8 últimos só sem o DDD" são os do servidor, letra por letra', () => {
    const corpo = (texto, nome) => {
      const m = texto.match(new RegExp(`export function ${nome}\\(bruto: unknown\\): string \\| null \\{([\\s\\S]*?)\\n\\}`));
      assert.ok(m, `a função ${nome} sumiu`);
      return m[1].replace(/\s+/g, ' ').trim();
    };
    const doFront = corpo(ler('lib', 'busca-de-conversa.ts'), 'chaveTelefone');
    assert.equal(doFront, corpo(doServidor('common', 'telefone-chave.ts'), 'chaveTelefone'));
    assert.match(servidor, /export function casaPelosOitoUltimos\(digitos: string\): boolean \{\s*return digitos\.length >= 8 && digitos\.length < 10;/);
    assert.match(ler('lib', 'busca-de-conversa.ts'), /if \(digitos\.length >= 8 && digitos\.length < 10\) return tel\.slice\(-8\) === digitos\.slice\(-8\);/);
    assert.equal(M.MIDIA_NAO_ABRE, textoDoServidor('MIDIA_NAO_ABRE'));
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
    // revisão de 22/12: a achada pelo servidor que está na leitura RECENTE (8 s) vai na versão de lá — não congela
    const r2 = B.juntarConversas(
      [],
      [{ telefone: '2', timestamp: 90, naoLidas: 0 }, { telefone: '3', timestamp: 10, naoLidas: 0 }],
      chave,
      [{ telefone: '3', timestamp: 200, naoLidas: 2 }],
    );
    assert.deepEqual(r2.map((c) => [c.telefone, c.naoLidas]), [['3', 2], ['2', 0]]);
  });

  caso('2ª revisão de 22/12: a recente vence nos campos vivos, mas o NOME e a foto que só a busca achou continuam na lista', () => {
    const chave = (c) => c.telefone;
    // O cliente do cardápio que só recebe os avisos do pedido: nas 500 linhas da leitura de 8 s, só SAÍDAS — sem nome.
    const recente = { telefone: '4', nome: null, foto: null, timestamp: 300, naoLidas: 1, pausada: false, pausadaAte: null, chamado: null };
    // A busca "maria" achou a conversa pelo cadastro (ou por uma mensagem antiga com o nome) — a cópia é de quando digitou.
    const achada = { telefone: '4', nome: 'Maria Souza', foto: 'https://foto/4', timestamp: 100, naoLidas: 0, pausada: true, pausadaAte: 'x', chamado: { id: 'c1' } };
    const [r] = B.juntarConversas([], [achada], chave, [recente]); // pelo nome, a lista da tela não casa (o nome é null)
    assert.equal(r.nome, 'Maria Souza'); // no ea8a280de: null — a linha, o avatar e o cabeçalho só com o número
    assert.equal(r.foto, 'https://foto/4');
    assert.deepEqual(
      [r.timestamp, r.naoLidas, r.pausada, r.pausadaAte, r.chamado],
      [300, 1, false, null, null], // vivos: os da recente, nunca a pausa e o chamado velhos da cópia da busca
    );
    // pelo NÚMERO, a recente casa na lista da tela e a achada traz o nome do cadastro: o nome também fica
    const [n] = B.juntarConversas([recente], [achada], chave, [recente]);
    assert.equal(n.nome, 'Maria Souza');
    assert.equal(n.naoLidas, 1);
    // a recente que já tem o nome e a foto fica com os dela (os do WhatsApp), e nada muda (o mesmo objeto)
    const comNome = { ...recente, nome: 'Maria', foto: 'https://foto/da-recente' };
    const [m] = B.juntarConversas([], [achada], chave, [comNome]);
    assert.equal(m, comNome);
    // só o nome na recente: o nome fica o dela, a foto vem da achada
    const [f] = B.juntarConversas([], [achada], chave, [{ ...recente, nome: 'Maria' }]);
    assert.deepEqual([f.nome, f.foto], ['Maria', 'https://foto/4']);
    // só a busca achou (fora da leitura recente): vai como veio
    const [s] = B.juntarConversas([], [achada], chave, []);
    assert.equal(s, achada);
    assert.deepEqual([...B.CAMPOS_QUE_A_BUSCA_ACHA], ['nome', 'foto']);
  });

  caso('revisão de 22/12: o cache dos arquivos abertos tem teto e libera o blob: de quem sai, nunca o que está na tela', () => {
    const liberados = [];
    const c = M.criarCacheDeArquivos(2, (u) => liberados.push(u));
    c.guardar('a', 'blob:a', 'audio/ogg');
    c.guardar('b', 'blob:b', 'audio/ogg');
    c.guardar('c', 'blob:c', 'audio/ogg');
    assert.deepEqual(liberados, ['blob:a']); // o mais antigo saiu e foi liberado
    assert.equal(c.tamanho(), 2);
    assert.equal(c.pegar('a'), null);
    assert.deepEqual(c.pegar('b'), { url: 'blob:b', mime: 'audio/ogg' }); // pegar = usado agora
    c.guardar('d', 'blob:d', 'video/mp4');
    assert.deepEqual(liberados, ['blob:a', 'blob:c']);
    const soltaB = c.usar('b');
    const soltaD = c.usar('d');
    const e = c.guardar('e', 'blob:e', 'application/pdf');
    assert.equal(e.url, 'blob:e'); // o que acabou de entrar não sai na mesma hora
    assert.equal(c.tamanho(), 3); // b e d estão na tela: ninguém sai
    assert.deepEqual(liberados, ['blob:a', 'blob:c']);
    soltaD();
    soltaD(); // soltar duas vezes não conta duas
    assert.deepEqual(liberados, ['blob:a', 'blob:c', 'blob:d']);
    assert.equal(c.tamanho(), 2);
    assert.deepEqual(c.guardar('e', 'blob:e2', 'application/pdf'), { url: 'blob:e', mime: 'application/pdf' });
    assert.deepEqual(liberados, ['blob:a', 'blob:c', 'blob:d', 'blob:e2']); // a segunda abertura junta é liberada
    soltaB();
    assert.equal(c.tamanho(), 2);
    assert.equal(typeof c.usar('nao-existe'), 'function');
  });

  caso('revisão de 22/12: a recusa definitiva não oferece "tentar de novo"; o tipo que não toca diz o motivo', () => {
    assert.equal(M.valeTentarDeNovo(404, undefined), false);
    assert.equal(M.valeTentarDeNovo(400, 'MIDIA_NAO_ABRE'), false);
    assert.equal(M.valeTentarDeNovo(400, undefined), true); // a Meta ou a Evolution não entregou agora
    assert.equal(M.valeTentarDeNovo(503, undefined), true);
    assert.equal(M.valeTentarDeNovo(undefined, undefined), true);
    assert.match(M.naoTocaNoNavegador('audio', 'audio/amr'), /não toca áudio AMR\. Baixe o áudio/);
    assert.match(M.naoTocaNoNavegador('video', 'video/3gpp'), /não passa vídeo 3GPP\. Baixe o vídeo/);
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
    assert.match(comp, /<audio\s[\s\S]*?\bcontrols\b[\s\S]*?\/>/);
    assert.match(comp, /<video\s[\s\S]*?\bcontrols\b[\s\S]*?\/>/);
    assert.match(comp, /link\.download = nomeParaBaixar\(/);
    // revisão de 22/12: o áudio só toca pelo toque (o autoPlay tocava de novo a bolha que voltava à tela)…
    assert.doesNotMatch(comp.replace(/\/\/.*$/gm, ''), /autoPlay/);
    assert.match(comp, /if \(m\.midia === 'audio'\) setPediuTocar\(true\);/);
    // …o que o navegador não toca mostra o motivo e "Baixar"…
    assert.equal((comp.match(/onError=\{naoTocou\}/g) ?? []).length, 2);
    assert.match(comp, /naoTocaNoNavegador\(m\.midia, arq\.mime\)/);
    assert.match(comp, /download=\{nomeParaBaixar\(arq\.mime, chave, m\.midia\)\}/);
    // …o cache tem teto e libera o blob:, e a recusa definitiva não oferece "tentar de novo"
    assert.match(comp, /criarCacheDeArquivos\(ARQUIVOS_GUARDADOS, \(url\) => URL\.revokeObjectURL\(url\)\)/);
    assert.match(comp, /useEffect\(\(\) => \(arq \? arquivoCache\.usar\(chave\) : undefined\), \[chave, arq\]\);/);
    assert.match(comp, /tentarDeNovo: valeTentarDeNovo\(e\.status, e\.code\)/);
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
    // revisão de 22/12: a conversa do caso e o ?numero= da caixa são do MESMO número, nunca os 8 últimos (outro DDD)
    assert.match(doCaso, /mesmoTelefone\(x\?\.telefone, numero\)/);
    assert.equal((pagina.match(/mesmoTelefone\(c\??\.?telefone, alvo\)/g) ?? []).length, 2);
    assert.match(pagina, /juntarConversas\(daLista, achadas, cid, conversas\)/);
    for (const [nome, texto] of [['page.tsx', pagina], ['conversa-do-caso.tsx', doCaso], ['midia-msg.tsx', ler('components', 'whatsapp', 'midia-msg.tsx')]]) {
      assert.doesNotMatch(texto.replace(/\/\/.*$/gm, ''), /mesmoNumero\(/, `${nome} voltou a escolher a conversa pelos 8 últimos`);
    }
    // a busca da Central (os casos e as conversas de agora) mora nos filtros da tela limpa
    const central = ler('components', 'atendimento', 'limpo', 'filtros.ts');
    assert.equal((central.match(/casaPeloNumero\(c\.telefone, algarismosDaBusca\(busca\)\)/g) ?? []).length, 2);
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

  writeFileSync(join(tmp, 'inicial.mjs'), transpilar(ler('lib', 'inicial-do-nome.ts')));
  const I = await import(pathToFileURL(join(tmp, 'inicial.mjs')).href);
  caso('a bolinha: o emoji inteiro (nunca "�"), a primeira letra, e o telefone quando o nome não tem nada que se veja', () => {
    const casos = [
      ['Angelica', 'A'], ['kethellyn💔', 'K'], ['💕 Fá', 'F'], ['💋💋', '💋'], ['🅰️', '🅰'], ['érica', 'É'], ['  ana', 'A'],
      ['\u3164', '+'], ['\u200e\u2800', '+'], ['', '+'], [null, '+'],
    ];
    for (const [nome, esperado] of casos) {
      const letra = I.inicialDoNome(nome, '+');
      assert.equal(letra, esperado, `inicial de ${JSON.stringify(nome)}`);
      assert.ok(letra.isWellFormed(), `meio emoji na bolinha de ${JSON.stringify(nome)}`);
    }
    assert.equal(I.inicialDoNome('\u3164', '5521900000000'), '5');
    assert.equal(I.inicialDoNome(null, null), '?');
    assert.equal(I.nomeVisivel(' \u3164\u200b '), '');
    assert.equal(I.nomeVisivel(' 💕 Fá '), '💕 Fá');
    const pagina = ler('app', 'whatsapp', 'page.tsx');
    assert.match(pagina, /\{inicialDoNome\(nome, telefone\)\}/);
    assert.match(pagina, /nomeVisivel\(c\?\.nome\) \|\| foneFmt/);
  });

  console.log(`\ncheck:conversa-whatsapp — ${n} casos ok`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
