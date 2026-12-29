import { LADO_DA_PLACA_CM, TEXTO_DA_PLACA } from './cameras.regras';
import { LADO_DA_PLACA, gerarPlaca } from './placa-pdf';
import { semEspacos, textoDoPdf } from './texto-do-pdf.teste-spec';

// A PLACA DAS CÂMERAS (CD-8): uma folha só, de 30 por 30 centímetros, com o texto da lei inteiro e nada mais escrito.

it('sai com 30 por 30 centímetros, numa página, com o texto da lei', async () => {
  const pdf = await gerarPlaca();
  const paginas = [...pdf.toString('latin1').matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
  expect(paginas).toHaveLength(1);
  for (const lado of paginas[0]) expect((lado / 72) * 2.54).toBeCloseTo(LADO_DA_PLACA_CM, 2);
  expect(LADO_DA_PLACA).toBeCloseTo(850.39, 1);
  expect(textoDoPdf(pdf)).toBe(semEspacos(TEXTO_DA_PLACA));
});
