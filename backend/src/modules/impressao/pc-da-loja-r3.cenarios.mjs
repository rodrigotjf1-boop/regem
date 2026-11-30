// Cenários do PC DA LOJA da auditoria de Impressão, RODADA 3 (30/11/2026) — as peças que a estação e o agente das lojas em modo
// nuvem dividem (edge/escpos.mjs). Roda em Node puro (os módulos são ESM e o jest do backend é CommonJS): imprime UM JSON com o
// resultado de cada cenário, e o pc-da-loja-r3.spec.ts confere. Não usa banco nem impressora de verdade (a "impressora" de rede
// é um servidor TCP local).
import net from 'node:net';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memoriaDeImpressos, enviarTcpComEntrega, corpoDoAvisoDoAgente, daTentativa } from '../../../edge/escpos.mjs';

const pasta = mkdtempSync(join(tmpdir(), 'pc-da-loja-r3-'));
const r = {};
// Os avisos de "não gravei" dos módulos saem no stderr — o JSON do resultado é a ÚLTIMA linha do stdout.
console.error = () => undefined;

// Uma "impressora" de rede: recebe os bytes e, conforme o modo, fecha a conexão (normal) ou a segura aberta (IMP-R3-03).
function impressoraDeRede({ seguraAberta }) {
  let recebidos = 0;
  let conexoes = 0;
  const abertas = new Set();
  // `allowHalfOpen`: sem ele o Node fecha o lado do servidor sozinho quando o PC termina de mandar — a impressora que segura a
  // conexão não fecharia nunca.
  const srv = net.createServer({ allowHalfOpen: seguraAberta }, (sock) => {
    conexoes++;
    abertas.add(sock);
    sock.on('close', () => abertas.delete(sock));
    sock.on('error', () => undefined);
    sock.on('data', (c) => { recebidos += c.length; });
    sock.on('end', () => { if (!seguraAberta) sock.end(); }); // a normal fecha quando o PC termina; a outra nunca
  });
  return new Promise((ok) =>
    srv.listen(0, '127.0.0.1', () =>
      ok({
        porta: srv.address().port,
        recebidos: () => recebidos,
        conexoes: () => conexoes,
        fechar: () => new Promise((f) => { for (const s of abertas) s.destroy(); srv.close(() => f()); }),
      }),
    ),
  );
}
const conectar = (o) => net.createConnection(o);

try {
  // ---- IMP-R3-03: a impressora recebe e segura a conexão — entrega INCERTA, não falha (o agente não repete a via) ----
  {
    const buffer = Buffer.from('CUPOM\n'.repeat(50));
    const segura = await impressoraDeRede({ seguraAberta: true });
    const ini = Date.now();
    let res;
    try {
      res = await enviarTcpComEntrega({ host: '127.0.0.1', porta: segura.porta, buffer, conectarMs: 1500, enviarMs: 400, conectar });
    } catch (e) {
      res = { rejeitou: String(e?.message ?? e) };
    }
    await new Promise((ok) => setTimeout(ok, 50));
    r.seguraAberta = { ...res, recebidos: segura.recebidos(), esperado: buffer.length, conexoes: segura.conexoes(), ms: Date.now() - ini };
    await segura.fechar();

    const normal = await impressoraDeRede({ seguraAberta: false });
    try {
      r.normal = await enviarTcpComEntrega({ host: '127.0.0.1', porta: normal.porta, buffer, conectarMs: 1500, enviarMs: 2000, conectar });
    } catch (e) {
      r.normal = { rejeitou: String(e?.message ?? e) };
    }
    const portaFechada = normal.porta;
    await normal.fechar();
    // Desligada (não aceita conexão): nada foi entregue → REJEITA (a nova tentativa é segura).
    try {
      r.desligada = await enviarTcpComEntrega({ host: '127.0.0.1', porta: portaFechada, buffer, conectarMs: 1000, enviarMs: 1000, conectar });
    } catch (e) {
      r.desligada = { rejeitou: String(e?.message ?? e) };
    }
  }

  // ---- IMP-R2-07 (rodada 3): o disco enche no meio da compactação — o arquivo de antes fica inteiro ----
  {
    const arq = join(pasta, 'memoria.log');
    const m = memoriaDeImpressos(arq, { limiteDoArquivo: 1_000_000 }); // compacta só quando o teste pede
    for (let i = 0; i < 9_999; i++) m.lembrar(`J${i + 1}`);
    // Disco que aceita 5 linhas e enche (ENOSPC), no arquivo ao lado ou no próprio — como o auditor mediu.
    let escritas = 0;
    const discoCheio = {
      appendFileSync, readFileSync, renameSync, unlinkSync,
      writeFileSync: (caminho, texto) => {
        escritas++;
        writeFileSync(caminho, String(texto).split('\n').slice(0, 5).join('\n') + '\n');
        const e = new Error('ENOSPC: no space left on device, write');
        e.code = 'ENOSPC';
        throw e;
      },
    };
    const m2 = memoriaDeImpressos(arq, { fs: discoCheio, limiteDoArquivo: 1_000_000 });
    const compactou = m2.compactar();
    // O serviço reinicia: a memória lê o arquivo de novo.
    const depois = memoriaDeImpressos(arq);
    r.discoCheio = {
      compactou,
      escritas,
      tamanhoDepois: depois.tamanho(),
      temOUltimo: depois.tem('J9999'),
      temOPrimeiro: depois.tem('J1'),
      sobrouOAoLado: existsSync(`${arq}.novo`),
    };
    // Com o disco bom, a compactação troca o arquivo inteiro (e nada sobra ao lado).
    const ok = memoriaDeImpressos(arq, { limiteDoArquivo: 1_000_000 });
    const trocou = ok.compactar();
    const releu = memoriaDeImpressos(arq);
    r.discoBom = { trocou, tamanho: releu.tamanho(), temOUltimo: releu.tem('J9999'), sobrouOAoLado: existsSync(`${arq}.novo`) };
  }

  // ---- IMP-R3-02 / IMP-R1-04: os avisos levam a marca da tentativa; IMP-R3-03: o "impresso" incerto diz que é incerto ----
  r.avisos = {
    erro: corpoDoAvisoDoAgente({ ok: false, maquina: 'CAIXA-A', erro: 'caiu', tentativa: '0123456789abcdef' }),
    impresso: corpoDoAvisoDoAgente({ ok: true, maquina: 'CAIXA-A', tentativa: '0123456789abcdef' }),
    impressoIncerto: corpoDoAvisoDoAgente({ ok: true, maquina: 'CAIXA-A', tentativa: '0123456789abcdef', incerta: 'confira a via' }),
    semMarca: corpoDoAvisoDoAgente({ ok: false, maquina: 'CAIXA-A', erro: 'caiu' }),
    daTentativa: daTentativa({ id: 'x', tentativa: '0123456789abcdef' }),
    daTentativaSem: daTentativa({ id: 'x' }),
  };
} finally {
  rmSync(pasta, { recursive: true, force: true });
}

console.log(JSON.stringify(r));
