/**
 * A configuração de sempre (jest.config.js) sem conferir os tipos. O ts-jest comum monta o programa inteiro do backend
 * antes do primeiro teste, o que leva mais de um minuto e uns 3 GB até para um spec sem banco.
 *
 * Serve a dois: um spec solto em segundos, para quem está escrevendo (`npm run test:rapido -- <spec>`), e a bateria do
 * GitHub, desde 27/12/2026. Quem confere os tipos lá é o job do build, uma vez, com as specs dentro
 * (`tsc --noEmit -p tsconfig.json`). Passar aqui não substitui essa conferência.
 */
const base = require('./jest.config.js');

module.exports = {
  ...base,
  transform: { '^.+\\.ts$': ['ts-jest', { diagnostics: false, tsconfig: '<rootDir>/../tsconfig.rapido.json' }] },
};
