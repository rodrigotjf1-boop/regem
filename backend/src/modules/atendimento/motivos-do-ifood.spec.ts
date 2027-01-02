import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MOTIVOS_DE_RECUSA_IFOOD } from './disputa-ifood.service';
import { MOTIVO_IFOOD } from './gestor-whatsapp-decisao';

// OS MOTIVOS DO IFOOD EM PORTUGUÊS (ERR-2190, 02/01/2027): "propor mais tempo" mostrava LACK_OF_DRIVERS, ORDER_OUT_FOR_DELIVERY… como o
// iFood manda. A mesma tradução mora em três lugares (a tela da loja, o WhatsApp do gestor e o app de atendimento): aqui elas se conferem.
const raiz = join(__dirname, '..', '..', '..', '..');
const ler = (...p: string[]) => readFileSync(join(raiz, ...p), 'utf8');
const bloco = (texto: string, inicio: string) => {
  const i = texto.indexOf(inicio);
  expect(i).toBeGreaterThan(-1);
  return texto.slice(i, texto.indexOf('};', i));
};
const pares = (b: string) => Object.fromEntries([...b.matchAll(/'?([A-Z][A-Z_]{4,})'?:\s*'([^']+)'/g)].map((m) => [m[1], m[2]]));

describe('os motivos do iFood', () => {
  it('os códigos que o iFood já mandou nas disputas têm tradução, a mesma nos três lugares', () => {
    const jaVieram = [
      'HIGH_STORE_DEMAND', 'LACK_OF_DRIVERS', 'DRIVER_IS_ALREADY_AT_THE_ADDRESS', 'ORDER_OUT_FOR_DELIVERY', 'OPERATIONAL_ISSUES', 'STORE_SYSTEM_ISSUES',
      'OTHER_REASONS', 'STORE_INTERNAL_DIFFICULTIES',
    ];
    for (const c of [...jaVieram, ...MOTIVOS_DE_RECUSA_IFOOD]) expect([c, /^[A-ZÀ-Ú][a-zà-ú ]/.test(MOTIVO_IFOOD[c] ?? '')]).toEqual([c, true]);
    expect(pares(bloco(ler('frontend', 'src', 'components', 'atendimento', 'disputa-ifood.tsx'), 'export const MOTIVO_IFOOD'))).toEqual(MOTIVO_IFOOD);
    expect(pares(bloco(ler('app-atendimento', 'lib', 'modelo.dart'), 'const motivoIfood'))).toEqual(MOTIVO_IFOOD);
  });

  it('a lista da recusa na tela é a que o servidor aceita, nem mais nem menos', () => {
    const tela = ler('frontend', 'src', 'components', 'atendimento', 'disputa-ifood.tsx');
    const i = tela.indexOf('const MOTIVOS_DE_RECUSA = [');
    expect([...tela.slice(i, tela.indexOf('];', i)).matchAll(/'([A-Z_]+)'/g)].map((m) => m[1])).toEqual([...MOTIVOS_DE_RECUSA_IFOOD]);
  });
});
