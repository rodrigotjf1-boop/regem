// Cenários do PC da loja com Windows (edge/escpos.mjs — IMP-R1-08 e IMP-R1-18). Roda em Node puro (o módulo é ESM; o jest é
// CommonJS) e imprime o resultado em JSON na última linha.
import { spawnSync } from 'node:child_process';
import { resultadoDoRawPrint, RAW_PRINT_INCERTA, LISTAR_IMPRESSORAS_PS, nomesDasImpressoras } from '../../../edge/escpos.mjs';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const r = {
  incertaE3: RAW_PRINT_INCERTA === 3,
  ok: resultadoDoRawPrint(0, ''),
  incerta: resultadoDoRawPrint(3, 'ENTREGA-INCERTA: ...'),
  falhou: resultadoDoRawPrint(1, '  OpenPrinter falhou (impressora nao encontrada?): 1801  '),
  falhouSemTexto: resultadoDoRawPrint(1, ''),
  morto: resultadoDoRawPrint(null, ''),
  // IMP-R1-18: a saída em base64; aviso no meio não vira nome.
  nomes: nomesDasImpressoras(`${b64('Impressora Térmica Ção')}\r\nAVISO: algo não ok\r\n\r\n${b64('EPSON TM-T20')}\r\n`),
};
// No Windows: o comando de verdade, com o Get-Printer de mentira devolvendo nomes com acento.
if (process.platform === 'win32') {
  const falso = "function Get-Printer { @([pscustomobject]@{ Name = 'Impressora Térmica Ção' }, [pscustomobject]@{ Name = 'EPSON TM-T20' }) }; ";
  const p = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', falso + LISTAR_IMPRESSORAS_PS], { encoding: 'utf8' });
  r.doPowershell = { status: p.status, nomes: nomesDasImpressoras(p.stdout) };
}
console.log(JSON.stringify(r));
