import { BadRequestException } from '@nestjs/common';
import { REGRA_COM_REPETICAO, rotuloDaEscolha, vezesPorOpcao } from '../../common/adicionais';
import { CardapioService } from './cardapio.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// DES-R1-35 (auditoria de Desempenho, rodada 2, 05/12/2026): a conferência das escolhas de cada linha do checkout
// (`conferirEscolhas`) somava a quantidade de cada etapa varrendo TODAS as escolhas da linha — 24 linhas com 12 etapas e 24
// escolhas cada = 6.936 leituras de `grupoId`. Agora a soma de cada etapa sai de uma passada pelas escolhas (600 leituras) e
// as etapas seguem na ordem delas. A prova chama o `conferirEscolhas` de verdade, conta as leituras de `grupoId` por `Proxy`
// em cada opção e confere, contra a cópia literal da função antiga, o preço, os rótulos e a ordem — e, nas linhas recusadas, a
// PRIMEIRA mensagem (opção inválida, esgotada, abaixo do mínimo, acima do máximo, várias falhas na mesma linha).

type Etapas = { grupos: any[]; porId: Map<string, any>; regraDoGrupoId: Map<string, string> };

/** A cópia literal da função antiga (a régua da equivalência). */
async function conferirEscolhasAntiga(etapas: Etapas, opcaoIds: string[], foraDeVenda: (origens: string[]) => Promise<Set<string>>) {
  const brutas = (opcaoIds ?? []).filter(Boolean);
  const distintas = [...new Set(brutas)];
  const { grupos, porId, regraDoGrupoId } = etapas;
  const regraDe = (id: string) => regraDoGrupoId.get(porId.get(id)?.grupoId ?? '');
  const invalida = distintas.find((id) => !porId.has(id));
  if (invalida) throw new BadRequestException('Opção inválida para este produto.');
  const origensEscolhidas = [...new Set(distintas.map((id) => porId.get(id)?.origemOpcaoId).filter(Boolean))] as string[];
  if (origensEscolhidas.length) {
    const fora = await foraDeVenda(origensEscolhidas);
    const esgotada = distintas.map((id) => porId.get(id)).find((o) => o?.origemOpcaoId && fora.has(o.origemOpcaoId));
    if (esgotada) throw new BadRequestException(`O adicional "${esgotada.nome}" está esgotado agora. Tire do pedido para continuar.`);
  }
  const qtdPorOpcao = vezesPorOpcao(brutas, (id) => regraDe(id) === REGRA_COM_REPETICAO);
  for (const g of grupos) {
    const n = [...qtdPorOpcao.entries()]
      .filter(([id]) => porId.get(id)!.grupoId === g.id)
      .reduce((s, [, q]) => s + q, 0);
    const min = g.obrigatorio ? Math.max(1, g.min ?? 1) : g.min ?? 0;
    if (n < min) {
      throw new BadRequestException(`Escolha ${min === 1 ? 'uma opção' : `pelo menos ${min} opções`} em "${g.nome}".`);
    }
    if (g.max != null && n > g.max) {
      throw new BadRequestException(`Escolha no máximo ${g.max} em "${g.nome}".`);
    }
  }
  let precoDelta = 0;
  const labels: string[] = [];
  for (const [id, q] of qtdPorOpcao) {
    const o = porId.get(id)!;
    if ((o.codigoPdv ?? '').trim()) precoDelta += Number(o.precoDelta) * q;
    labels.push(rotuloDaEscolha(o.nome, q));
  }
  return { precoDelta, labels };
}

const conferirNovo = (etapas: Etapas, opcaoIds: string[], fora: (o: string[]) => Promise<Set<string>>) =>
  (CardapioService.prototype as any).conferirEscolhas.call({}, etapas, opcaoIds, fora) as Promise<{ precoDelta: number; labels: string[] }>;

/** O resultado ou a recusa (classe e mensagem), para comparar os dois caminhos. */
const desfecho = (p: Promise<any>) =>
  p.then(
    (r) => ({ ok: r }),
    (e) => ({ erro: `${e?.constructor?.name}: ${e?.message}` }),
  );

const semNadaEsgotado = async () => new Set<string>();

/**
 * As etapas de um produto: `nEtapas` etapas com `porEtapa` opções cada. A 1ª etapa aceita repetição; as obrigatórias e os
 * limites vêm de `ajuste(i)`. As opções levam preços em quartos de real (R$ 0,25 a R$ 1,50) e uma em cada três é informativa
 * (sem código PDV: não soma preço). `contador` (opcional) conta as leituras de `grupoId`.
 */
function etapasDoProduto(
  p: number,
  nEtapas: number,
  porEtapa: number,
  ajuste: (i: number) => Partial<{ min: number | null; max: number | null; obrigatorio: boolean }> = () => ({}),
  contador?: { n: number },
): Etapas {
  const grupos: any[] = [];
  const porId = new Map<string, any>();
  const regraDoGrupoId = new Map<string, string>();
  for (let i = 0; i < nEtapas; i++) {
    const gid = `p${p}-g${i}`;
    grupos.push({ id: gid, produtoId: `p${p}`, nome: `Etapa ${i + 1}`, min: 0, max: 3, obrigatorio: false, origemComplementoId: null, ...ajuste(i) });
    regraDoGrupoId.set(gid, i === 0 ? REGRA_COM_REPETICAO : 'varias_sem_repeticao');
    for (let j = 0; j < porEtapa; j++) {
      const o = {
        id: `p${p}-g${i}-o${j}`,
        grupoId: gid,
        nome: `Opção ${i + 1}.${j + 1}`,
        precoDelta: (((i + j) % 6) + 1) * 0.25,
        codigoPdv: (i + j) % 3 === 2 ? null : `PDV${i}${j}`,
        origemOpcaoId: j === 0 ? `orig-${p}-${i}` : null,
      };
      porId.set(
        o.id,
        contador
          ? new Proxy(o, {
              get(alvo, chave, rec) {
                if (chave === 'grupoId') contador.n++;
                return Reflect.get(alvo, chave, rec);
              },
            })
          : o,
      );
    }
  }
  return { grupos, porId, regraDoGrupoId };
}

/** As escolhas da linha do cenário do auditor: as 2 opções de cada uma das 12 etapas, e a 1ª opção repetida (3x na 1ª etapa). */
const escolhasDaLinha = (p: number, nEtapas = 12, porEtapa = 2) => {
  const ids: string[] = [];
  for (let i = 0; i < nEtapas; i++) for (let j = 0; j < porEtapa; j++) ids.push(`p${p}-g${i}-o${j}`);
  ids.splice(1, 0, `p${p}-g0-o0`); // a repetição (a 1ª etapa aceita): "2x Opção 1.1"
  return ids;
};

describe('DES-R1-35 — a conferência das escolhas soma cada etapa numa passada', () => {
  it('contagem: 24 linhas × 12 etapas × 2 opções com repetição — 6.936 leituras de grupoId → 600; o mesmo preço e os mesmos rótulos', async () => {
    const antigo = { n: 0 };
    const novo = { n: 0 };
    let precoAntigo = 0;
    let precoNovo = 0;
    for (let p = 1; p <= 24; p++) {
      const escolhas = escolhasDaLinha(p);
      const a = await conferirEscolhasAntiga(etapasDoProduto(p, 12, 2, undefined, antigo), escolhas, semNadaEsgotado);
      const b = await conferirNovo(etapasDoProduto(p, 12, 2, undefined, novo), escolhas, semNadaEsgotado);
      expect(b).toEqual(a);
      expect(b.labels).toHaveLength(24);
      precoAntigo += a.precoDelta;
      precoNovo += b.precoDelta;
    }
    // Por linha: 1 leitura da regra da opção repetida + 12 etapas × 24 escolhas (antes) ou + 24 (agora, uma por escolha).
    expect(antigo.n).toBe(24 * (1 + 12 * 24));
    expect(novo.n).toBe(24 * (1 + 24));
    expect(precoNovo).toBe(precoAntigo);
  });

  it('equivalência: o preço, os rótulos e a ordem em 300 linhas sorteadas (repetição, informativas, etapas vazias e limites)', async () => {
    // Um sorteio com semente fixa (determinístico): cada linha escolhe de 0 a 3 opções por etapa, com repetição em qualquer
    // etapa (só a 1ª aceita — nas outras conta uma vez), em ordem embaralhada.
    // Park–Miller (16807 × 2³¹ cabe nos 53 bits do número do JavaScript: a conta é exata).
    let semente = 20261205;
    const sorte = (n: number) => {
      semente = (semente * 16807) % 2147483647;
      return semente % n;
    };
    let aceitas = 0;
    let recusadas = 0;
    for (let p = 1; p <= 300; p++) {
      const nEtapas = 1 + sorte(12);
      const porEtapa = 1 + sorte(3);
      const etapas = etapasDoProduto(p, nEtapas, porEtapa, (i) =>
        i % 4 === 1 ? { obrigatorio: true, min: sorte(3) } : i % 4 === 2 ? { min: sorte(2), max: 1 + sorte(3) } : i % 4 === 3 ? { max: null } : {},
      );
      const ids: string[] = [];
      for (let i = 0; i < nEtapas; i++) for (let k = sorte(4); k > 0; k--) ids.push(`p${p}-g${i}-o${sorte(porEtapa)}`);
      for (let k = ids.length - 1; k > 0; k--) {
        const j = sorte(k + 1);
        [ids[k], ids[j]] = [ids[j], ids[k]];
      }
      if (sorte(10) === 0) ids.push(''); // id vazio: ignorado nos dois
      const a = await desfecho(conferirEscolhasAntiga(etapas, ids, semNadaEsgotado));
      const b = await desfecho(conferirNovo(etapas, ids, semNadaEsgotado));
      expect([p, b]).toEqual([p, a]);
      if ('ok' in a) aceitas++;
      else recusadas++;
    }
    // O sorteio passa pelos dois caminhos (aceita e recusa), senão a equivalência não prova nada.
    expect(aceitas).toBeGreaterThan(30);
    expect(recusadas).toBeGreaterThan(30);
  });

  it('equivalência da PRIMEIRA recusa: inválida, esgotada, abaixo do mínimo, acima do máximo e várias falhas na mesma linha', async () => {
    const etapas = () =>
      etapasDoProduto(7, 12, 2, (i) => (i === 3 ? { obrigatorio: true, min: 2 } : i === 5 ? { obrigatorio: true } : i === 8 ? { max: 1 } : {}));
    const base = ['p7-g3-o0', 'p7-g3-o1', 'p7-g5-o0'];
    const casos: [string, string[], (o: string[]) => Promise<Set<string>>, string][] = [
      ['tudo certo', base, semNadaEsgotado, ''],
      ['id de outro produto', [...base, 'p8-g0-o0'], semNadaEsgotado, 'Opção inválida para este produto.'],
      ['inválida e abaixo do mínimo: a inválida primeiro', ['p7-g5-o0', 'nao-existe'], semNadaEsgotado, 'Opção inválida para este produto.'],
      ['esgotada', base, async () => new Set(['orig-7-3']), 'O adicional "Opção 4.1" está esgotado agora. Tire do pedido para continuar.'],
      ['abaixo do mínimo de 2', ['p7-g3-o0', 'p7-g5-o0'], semNadaEsgotado, 'Escolha pelo menos 2 opções em "Etapa 4".'],
      ['obrigatória vazia', ['p7-g3-o0', 'p7-g3-o1'], semNadaEsgotado, 'Escolha uma opção em "Etapa 6".'],
      ['acima do máximo', [...base, 'p7-g8-o0', 'p7-g8-o1'], semNadaEsgotado, 'Escolha no máximo 1 em "Etapa 9".'],
      // Duas falhas: a etapa 4 (abaixo do mínimo) vem antes da 9 (acima do máximo) — vale a ordem das etapas, não a das escolhas.
      ['duas falhas: a 1ª etapa na ordem', ['p7-g8-o0', 'p7-g8-o1', 'p7-g5-o0', 'p7-g3-o0'], semNadaEsgotado, 'Escolha pelo menos 2 opções em "Etapa 4".'],
      // A repetição na etapa que não aceita conta uma vez: 2x a mesma opção na etapa 9 (máximo 1) passa.
      ['repetição onde não aceita conta 1', [...base, 'p7-g8-o0', 'p7-g8-o0'], semNadaEsgotado, ''],
      // Na 1ª etapa (aceita), 4x a mesma opção passa do máximo de 3.
      ['repetição acima do máximo', [...base, 'p7-g0-o0', 'p7-g0-o0', 'p7-g0-o0', 'p7-g0-o0'], semNadaEsgotado, 'Escolha no máximo 3 em "Etapa 1".'],
    ];
    for (const [nome, ids, fora, msg] of casos) {
      const a = await desfecho(conferirEscolhasAntiga(etapas(), ids, fora));
      const b = await desfecho(conferirNovo(etapas(), ids, fora));
      expect([nome, b]).toEqual([nome, a]);
      if (msg) expect([nome, b]).toEqual([nome, { erro: `BadRequestException: ${msg}` }]);
      else expect('ok' in b).toBe(true);
    }
  });
});
