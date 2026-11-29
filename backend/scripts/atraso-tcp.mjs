// O ATRASO DE REDE da noite simulada do atendente (`src/modules/atendente/atendente-carga-pg.spec.ts`): um proxy TCP que atrasa
// cada pedaço em N ms em cada sentido — a distância entre a API e o banco (60 ms por sentido ≈ os ~120 ms de ida e volta entre a
// API em Boston e o banco em São Paulo; 1 ms ≈ a API em São Paulo). Só destino local. Roda num processo à parte para o atraso não
// depender do processo do teste.
// Uso: node scripts/atraso-tcp.mjs <portaLocal> <hostDestino> <portaDestino> <msPorSentido>
import net from 'node:net';

const [portaLocal, hostDestino, portaDestino, msTxt] = process.argv.slice(2);
const ms = Math.max(0, Number(msTxt ?? 60));
if (!['127.0.0.1', 'localhost'].includes(String(hostDestino))) {
  console.error('só destino local');
  process.exit(1);
}

// Timers com o mesmo atraso disparam na ordem em que foram criados: a ordem dos bytes se mantém.
function atrasar(de, para) {
  de.on('data', (pedaco) => {
    setTimeout(() => {
      if (!para.destroyed) para.write(pedaco);
    }, ms);
  });
  de.on('end', () => setTimeout(() => para.end(), ms));
}

const srv = net.createServer((cli) => {
  cli.setNoDelay(true);
  const dst = net.connect(Number(portaDestino), hostDestino);
  dst.setNoDelay(true);
  atrasar(cli, dst);
  atrasar(dst, cli);
  const fechar = () => {
    cli.destroy();
    dst.destroy();
  };
  cli.on('error', fechar);
  dst.on('error', fechar);
});
srv.listen(Number(portaLocal), '127.0.0.1', () => console.log(`pronto ${portaLocal} -> ${hostDestino}:${portaDestino} (${ms} ms por sentido)`));
process.on('SIGTERM', () => process.exit(0));
