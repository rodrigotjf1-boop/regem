// Saúde do servidor local depois de atualizar/reverter — usado pelo atualizar.ps1 e reverter.ps1.
//
// Uso: node saude-local.mjs <porta> [versao-esperada] [porta-da-web]
//   Consulta GET /api/v1/ping (HTTPS com o certificado local; cai para HTTP) e imprime a versão.
//   Com a porta da web (EDGE-R1-88, auditoria do edge, PDF 345cb252): depois da API na versão certa, consulta também a
//   PÁGINA DE ENTRADA da web local (GET /entrar na porta pública da instalação, a do atalho "Regem (servidor local)") — só
//   passa com 200 e conteúdo. Antes a atualização aprovava a versão com o /entrar respondendo 500 o tempo todo. Sem o 3º
//   argumento (o atualizar.ps1 de um pacote anterior), nada muda.
//   EDGE-R2-23 (auditoria do edge, PDF cdf7a7e3): o /entrar respondia 200 com o HTML e o JS que ele carrega
//   (/_next/static/chunks/entrar.js) dava 404 — a volta aprovava e a tela de entrada ficava quebrada. Agora, com a página
//   respondendo, cada /_next/static/... que o HTML referencia (src= e href=, até 60) é pedido também, pela mesma conexão
//   (HTTPS ou HTTP) — só passa com 200 em todos. Não substitui o manifesto que a reversão confere ANTES de parar os serviços
//   (atualizacao-comum.ps1, Conferir-EntradaDaWeb): este confere o que o servidor SERVE, depois de subir.
//   EDGE-R2-23, reteste (auditoria do edge, PDF 6062b7b7): o JS da entrada que já estava VAZIO (0 bytes) quando a cópia foi
//   guardada respondia 200 com ZERO bytes e a sonda aprovava — o botão "Entrar" ficava sem ação. Agora o JS que a página carrega
//   tem de vir com conteúdo: 200 vazio ou só com espaços reprova ("web-recurso-vazio <caminho>"), e o JS que vem com uma página
//   HTML no lugar do script também ("web-recurso-html <caminho>"). A mesma régua do inventário e da volta
//   (atualizacao-comum.ps1, Exige-ConteudoNaEntrada/Motivo-SemConteudo); o CSS fica só com o 200.
//   Saída: 0 = respondeu (e, se informada, na versão esperada) · 1 = respondeu em OUTRA versão
//          · 2 = não respondeu (inclui o BANCO fora: o /ping devolve 503, e imprime "banco-fora")
//          · 4 = a API certa, mas a página de entrada não (imprime "web-http-<status>", "web-vazia" ou "web-sem-resposta"),
//            ou um arquivo que ela carrega não (imprime "web-recurso-<status> <caminho>", "web-recurso-sem-resposta <caminho>",
//            "web-recurso-vazio <caminho>" ou "web-recurso-html <caminho>").
//
// Antes o health-check aceitava "a porta TCP abriu" (ERR-048): o PowerShell 5.1 falha o TLS com
// o certificado local e o fallback por porta dava OK até para um processo que caía em seguida,
// sem nunca conferir se a versão NOVA estava no ar.
//
// Desde set/2026 o /ping também confere o Postgres local (`banco: true|false`) e responde 503
// quando ele está fora — então "API no ar, banco parado" REPROVA a atualização, em vez de
// aprová-la e deixar a loja sem operar.
import https from 'node:https';
import http from 'node:http';

const [, , portaArg, esperada, portaWebArg] = process.argv;
const porta = Number(portaArg) || 3001;
const portaWeb = Number(portaWebArg) || 0;

// Um GET na web local: { status, corpo, primeiro } ou null (sem resposta HTTP). `limite` = quanto do corpo guardar (o resto é
// lido e descartado); `primeiro` = o primeiro caractere do corpo que não é espaço ('' = o corpo inteiro vazio ou só espaços).
function pedirNaWeb(mod, caminho, accept, limite) {
  return new Promise((resolve) => {
    const req = mod.get(
      { host: '127.0.0.1', port: portaWeb, path: caminho, rejectUnauthorized: false, timeout: 8000, headers: { accept } },
      (res) => {
        let corpo = '';
        let primeiro = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          if (corpo.length < limite) corpo += c;
          if (!primeiro) primeiro = (/[^\t\n\v\f\r ﻿]/.exec(c) || [''])[0];
        });
        res.on('end', () => resolve({ status: res.statusCode, corpo, primeiro }));
        res.on('error', () => resolve(null));
      },
    );
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

// A página de entrada da web: { status, corpo } ou null (sem resposta HTTP). Até 512 KB do HTML (as referências a conferir).
const entrar = (mod) => pedirNaWeb(mod, '/entrar', 'text/html', 524288);

// Os /_next/static/... que o HTML da página de entrada referencia (scripts, folhas de estilo, preload) — sem repetir, até 60.
const MAX_RECURSOS = 60;
function recursosDaPagina(html) {
  const vistos = new Set();
  for (const m of String(html).matchAll(/(?:src|href)\s*=\s*"(\/_next\/static\/[^"#]+)"/g)) {
    vistos.add(m[1].replace(/&amp;/g, '&'));
    if (vistos.size >= MAX_RECURSOS) break;
  }
  return [...vistos];
}

function ping(mod) {
  return new Promise((resolve) => {
    const req = mod.get(
      { host: '127.0.0.1', port: porta, path: '/api/v1/ping', rejectUnauthorized: false, timeout: 4000 },
      (res) => {
        let corpo = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { if (corpo.length < 65536) corpo += c; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(corpo); } catch { /* corpo não-JSON */ }
          // 503 com `banco:false` = a API subiu mas o Postgres local está fora. Não é "sem
          // resposta": devolve o motivo real para o log da atualização (senão o operador lê
          // "a API nao respondeu" e vai procurar defeito no lugar errado).
          if (res.statusCode !== 200) return resolve(json?.banco === false ? { bancoFora: true } : null);
          resolve(json);
        });
      },
    );
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

const r = (await ping(https)) ?? (await ping(http));
if (r?.bancoFora) {
  console.log('banco-fora');
  process.exit(2);
}
if (!r || r.regem !== true) {
  console.log('sem-resposta');
  process.exit(2);
}
if (esperada && String(r.versao) !== String(esperada)) {
  console.log(String(r.versao ?? ''));
  process.exit(1);
}
if (portaWeb) {
  let mod = https;
  let w = await entrar(https);
  if (!w) {
    mod = http;
    w = await entrar(http);
  }
  if (!w) {
    console.log('web-sem-resposta');
    process.exit(4);
  }
  if (w.status !== 200) {
    console.log(`web-http-${w.status}`);
    process.exit(4);
  }
  if (!w.corpo.trim()) {
    console.log('web-vazia');
    process.exit(4);
  }
  // EDGE-R2-23: o que a página carrega responde também (a página sem o JS dela é a tela de entrada quebrada).
  for (const caminho of recursosDaPagina(w.corpo)) {
    const r2 = await pedirNaWeb(mod, caminho, '*/*', 0);
    if (!r2) {
      console.log(`web-recurso-sem-resposta ${caminho}`);
      process.exit(4);
    }
    if (r2.status !== 200) {
      console.log(`web-recurso-${r2.status} ${caminho}`);
      process.exit(4);
    }
    // EDGE-R2-23, reteste: o JS da entrada com conteúdo (o 200 de zero bytes é a tela de entrada sem o botão funcionar)
    if (/\.m?js$/.test(caminho.split('?')[0])) {
      if (!r2.primeiro) {
        console.log(`web-recurso-vazio ${caminho}`);
        process.exit(4);
      }
      if (r2.primeiro === '<') {
        console.log(`web-recurso-html ${caminho}`);
        process.exit(4);
      }
    }
  }
}
console.log(String(r.versao ?? ''));
process.exit(0);
