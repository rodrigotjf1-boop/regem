// ENCAMINHAR UMA PÁGINA AO APP — o miolo do proxy HTTPS do servidor da loja (edge-web.mjs): o pedido do aparelho vai ao Next
// interno (HTTP em 127.0.0.1) e a resposta volta ao aparelho.
//
// EDGE-R1-65 (auditoria do edge, rodada 1 do prompt único, 04/12/2026): a resposta do Next que parava NO MEIO (o processo
// caiu, a conexão interna fechou) deixava o aparelho esperando: o `upRes.pipe(res)` não encerra o destino quando a origem
// falha, e o `upRes` só emite o erro se houver quem escute — o navegador recebia o começo da página, a conexão ficava ABERTA
// e nada ia ao log. Agora:
//   - a falha da conexão interna ANTES da resposta: 502 "App iniciando" (como antes, EDGE-R1-08);
//   - a interrupção DEPOIS que a resposta começou (status e parte do corpo já foram): não dá para trocar por 502 — a
//     resposta externa é ENCERRADA (o navegador vê a queda e tenta de novo, em vez de esperar o resto para sempre);
//   - as duas vão ao log com o limitador de sempre (`registrarFalha`, EDGE-R1-08), uma linha por resposta;
//   - o aparelho que sai antes do fim (trocou de tela) solta a conexão interna — sem log: não é falha do app.
//
// SEM import de propósito: o teste avalia este arquivo como texto (como o log-com-limite.mjs) e passa o módulo `http`.

/**
 * Encaminha `req` ao Next interno e devolve a resposta em `res`.
 * `http`: o módulo http do Node; `host`/`porta`: onde o Next escuta; `registrarFalha`: o log com limite (tipo, mensagem);
 * `agora`: o relógio da duração (para o teste).
 */
export function encaminharAoApp(req, res, { http, host = '127.0.0.1', porta, registrarFalha, agora = () => Date.now() }) {
  const caminho = String(req.url || '').split('?')[0]; // só o caminho no log, sem a consulta
  const inicio = agora();
  let tratada = false; // a falha desta resposta já foi tratada (uma linha no log por resposta)
  let clienteSaiu = false; // o aparelho fechou antes do fim: soltar a conexão interna não é falha do app
  let up = null;
  const falhar = (etapa, e) => {
    if (tratada || clienteSaiu) return;
    tratada = true;
    registrarFalha(
      `proxy ${e?.code ?? 'erro'}`,
      `${etapa} de ${req.method} ${caminho} (${agora() - inicio} ms; Next interno em ${host}:${porta}): ${e?.message ?? e}`,
    );
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('App iniciando, tente de novo em instantes.');
    } else {
      // A resposta já começou: fecha a conexão SEM o fim da resposta — o navegador sabe que veio incompleta.
      res.destroy();
    }
    up?.destroy();
  };
  up = http.request({ host, port: porta, method: req.method, path: req.url, headers: req.headers }, (upRes) => {
    // A resposta do Next parou no meio: com quem escute, o `upRes` emite o erro ("aborted", ECONNRESET); o `close` sem a
    // resposta completa cobre a versão do Node que só fecha.
    upRes.on('error', (e) => falhar('no meio da resposta', e));
    upRes.on('close', () => {
      if (!upRes.complete) falhar('no meio da resposta', Object.assign(new Error('a resposta do app parou no meio'), { code: 'ECONNRESET' }));
    });
    res.writeHead(upRes.statusCode || 502, upRes.headers);
    upRes.pipe(res);
  });
  up.on('error', (e) => falhar(res.headersSent ? 'no meio da resposta' : 'antes da resposta', e));
  res.on('close', () => {
    if (res.writableFinished || tratada) return;
    clienteSaiu = true;
    up.destroy();
  });
  req.pipe(up);
}
