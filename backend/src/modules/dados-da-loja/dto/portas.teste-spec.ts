import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS: a prova de cada porta desta área (V100 e V158). Ela lê só os campos que a tela manda, cada um com o valor exato; o que veio a mais,
// ou torto, volta 400 com o nome do campo, antes de qualquer leitura.

export type Classe = new () => object;
/** O nome da porta, a classe e um corpo certo, com tudo o que ela aceita. */
export type Porta = [string, Classe, Record<string, unknown>];

export const recusa = (C: Classe, corpo: unknown): string => {
  try {
    lerPelaPorta(C as any, corpo);
  } catch (e: any) {
    expect(e.getStatus()).toBe(400);
    expect(e.getResponse().code).toBe('CORPO_INVALIDO');
    return e.getResponse().message;
  }
  throw new Error(`passou: ${JSON.stringify(corpo)}`);
};

/** `opcionais`: o que cada porta aceita que falte. `tortos`: o que o campo com aquele nome não aceita; "porta.campo" vale só naquela porta. */
export function provaDasPortas(certos: Porta[], opcionais: Record<string, string[]>, tortos: Record<string, unknown[]>): void {
  describe.each(certos)('a porta: %s', (nome, C, certo) => {
    it('aceita o que a tela manda, e só com o obrigatório', () => {
      const lido = lerPelaPorta(C as any, certo) as Record<string, unknown>;
      expect(Object.keys(lido).sort()).toEqual(Object.keys(certo).sort());
      const so = Object.fromEntries(Object.entries(certo).filter(([k]) => !opcionais[nome]?.includes(k)));
      expect(Object.keys(lerPelaPorta(C as any, so) as object).sort()).toEqual(Object.keys(so).sort());
    });

    it('recusa o campo a mais pelo nome, e o corpo que não é um objeto', () => {
      expect(recusa(C, { ...certo, tenantId: certo.lojaId ?? 'x' })).toContain('Campo que a tela não manda: "tenantId".');
      for (const x of [null, undefined, 'oi', [certo], 5]) expect(recusa(C, x)).toBe('O pedido precisa vir num objeto JSON.');
    });

    it('recusa cada valor torto, dizendo o campo; e o obrigatório que faltou', () => {
      for (const campo of Object.keys(certo)) {
        const errados = tortos[`${nome}.${campo}`] ?? tortos[campo];
        expect([campo, Array.isArray(errados)]).toEqual([campo, true]);
        // `null` num campo opcional é o mesmo que não mandar.
        for (const v of errados.filter((x) => x !== null || !opcionais[nome]?.includes(campo))) expect(recusa(C, { ...certo, [campo]: v })).toContain(`${campo}: `);
        if (opcionais[nome]?.includes(campo)) continue;
        const { [campo]: _sem, ...resto } = certo;
        expect(recusa(C, resto)).toContain(`${campo}: `);
      }
    });
  });
}
