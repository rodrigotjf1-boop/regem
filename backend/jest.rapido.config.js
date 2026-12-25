/**
 * Um spec solto em segundos, para a volta curta de quem está escrevendo: `npm run test:rapido -- <spec>`.
 *
 * É a configuração de sempre (jest.config.js) sem conferir os tipos: o ts-jest comum monta o programa inteiro do backend
 * antes do primeiro teste, o que leva mais de um minuto e uns 3 GB até para um spec sem banco. Quem confere os tipos é o
 * `npm run build` e o `npm test`, que o CI roda inteiro. Passar aqui não substitui nenhum dos dois.
 */
const base = require('./jest.config.js');

module.exports = {
  ...base,
  transform: { '^.+\\.ts$': ['ts-jest', { diagnostics: false, tsconfig: '<rootDir>/../tsconfig.rapido.json' }] },
};
