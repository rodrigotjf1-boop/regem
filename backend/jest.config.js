/** Jest — testes unitários das regras de negócio (mockando o Drizzle quando preciso). */

// O pdfkit 0.20+ e as peças dele (fontkit 3, @noble 2, png-js 3…) são só ESM. O jest só as carrega por `require` quando
// o Node tem o `vm.SourceTextModule` com o `hasAsyncGraph`: Node 24.9 ou maior E a opção `--experimental-vm-modules`,
// que o `npm test` liga. Rodado de outro jeito (`npx jest`, Node 22), toda suíte que chega ao pdfkit cairia com
// "Must use import to load ES Module"; aqui a recusa é uma só, logo no início, e diz como rodar.
const vm = require('node:vm');
if (typeof vm.SourceTextModule?.prototype?.hasAsyncGraph !== 'function') {
  throw new Error(
    `Os testes do backend rodam pelo npm test, no Node 24.9 ou maior (este é o ${process.version}):\n` +
      '  npm test -- src/common            (uma pasta ou um arquivo)\n' +
      '  npm test -- --runInBand <spec>    (as opções do jest vão depois do --)\n' +
      'O npm test liga o --experimental-vm-modules, que o jest precisa para carregar as peças só ESM do pdfkit.',
  );
}

module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: { '^.+\\.ts$': 'ts-jest' },
  testEnvironment: 'node',
  // O erro e as datas como o Postgres os mandou (o mesmo import do `drizzle.module.ts`): as specs montam o próprio `drizzle(…)`.
  setupFiles: ['<rootDir>/db/contrato-do-banco.ts'],
  // Com o --experimental-vm-modules, os módulos ESM (o pdfkit e a família dele) carregados em cada arquivo de teste não
  // voltam à memória no fim dele: o trabalhador cresce até cair ("Jest worker ran out of memory and crashed", 5 suítes
  // no CI, perto dos ~4 GB do V8). Acima do limite, o jest troca o trabalhador entre um arquivo e outro. Com 1 GB ele
  // trocava quase a cada arquivo (o trabalhador já passa disso no começo) e cada parte do CI foi de ~5 a ~30 minutos.
  // Em 27/12/2026 o programa de tipos passou dos 2.560 MB e o mesmo aconteceu de novo: subir o número só adiaria. A
  // bateria do GitHub passou a rodar pelo jest.rapido.config.js, sem os tipos, que o job do build confere (ERR-2063).
  workerIdleMemoryLimit: '2560MB',
};
