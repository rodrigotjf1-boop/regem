import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// IMP-R1-14 (auditoria da Impressão, 28/11/2026): a linha de duas colunas do cupom ('@LR<descrição>|<valor>') era CORTADA no fim
// quando não cabia — "+ 1 Batata frita com cheddar e bacon" por R$ 14,90 saía no papel de 58 mm sem o valor (no de 80 mm, com uma
// descrição maior, também). Agora o valor é reservado primeiro e a descrição quebra na largura que sobra. O edge/escpos.mjs é ESM:
// roda num node à parte, com os bytes que vão à impressora.
function rodar(codigo: string): any {
  const mod = join(__dirname, '..', '..', '..', 'edge', 'escpos.mjs').replace(/\\/g, '/');
  const code = `import * as e from 'file:///${mod.replace(/^\//, '')}';\n${codigo}`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { maxBuffer: 16 * 1024 * 1024 }).toString());
}

describe('linha de duas colunas no ESC/POS (IMP-R1-14)', () => {
  it('a linha da alteração no papel de 58 mm: a descrição quebra e o valor sai inteiro na última linha', () => {
    const linhas: string[] = rodar(`process.stdout.write(JSON.stringify(e.linhasDuasColunas('+ 1 Batata frita com cheddar e bacon', '14,90', 32)))`);
    expect(linhas.length).toBeGreaterThan(1);
    for (const l of linhas) expect(l.length).toBeLessThanOrEqual(32);
    expect(linhas[linhas.length - 1].endsWith('14,90')).toBe(true);
    expect(linhas.join(' ').replace(/\s+/g, ' ')).toContain('+ 1 Batata frita com cheddar e bacon');
  });

  it('o cupom inteiro: os bytes do 58 mm e do 80 mm (descrição maior) trazem o valor', () => {
    const [b58, b80] = rodar(`
      const c58 = '@LR+ 1 Batata frita com cheddar e bacon|14,90';
      const c80 = '@LR+ 2 Hamburguer artesanal duplo com cheddar, bacon e cebola caramelizada|-59,80';
      process.stdout.write(JSON.stringify([e.renderEscpos(c58, 58).toString('latin1'), e.renderEscpos(c80, 80).toString('latin1')]));`);
    expect(b58).toContain('14,90');
    expect(b80).toContain('-59,80');
    expect(b80).toContain('caramelizada');
  });

  it('o que cabe continua numa linha só, com o valor alinhado à direita; palavra enorme é cortada em pedaços', () => {
    const r = rodar(`process.stdout.write(JSON.stringify([
      e.linhasDuasColunas('1 Refri', '6,00', 32),
      e.linhasDuasColunas('X'.repeat(40), '6,00', 32),
    ]))`);
    expect(r[0]).toEqual([`1 Refri${' '.repeat(32 - 7 - 4)}6,00`]);
    for (const l of r[1]) expect(l.length).toBeLessThanOrEqual(32);
    expect(r[1][r[1].length - 1].endsWith('6,00')).toBe(true);
    expect(r[1].join('').replace(/[\s6,0]/g, '').length).toBe(40);
  });
});
