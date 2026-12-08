import { generateKeyPairSync, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { EdgeService } from './edge.service';
import * as selecao from './release-selecao';
import type { ReleaseLinha } from './release-selecao';
import { mensagemV2 } from '../../common/update-assinatura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As funções novas (e a assinatura nova da escolha) por `as any`: a prova no código antigo roda este mesmo arquivo.
const { assinaturaVencida, escolherRelease, releaseComAssinaturaVencida } = selecao as any;

// EDGE-R1-106 (auditoria do Edge, PDF 345cb252): servidor na 1.32.1 e duas versões ativas em 100% — a 1.32.3 com a assinatura v2
// vencida há 1 h e a 1.32.2 válida por mais 24 h. A nuvem oferecia a 1.32.3 (a mais nova, sem olhar a validade); o verificador do
// instalador (`verify-update.mjs`) devolvia 3 (vencida) para ela e 0 para a 1.32.2 — a loja não recebia a versão que instalaria.
// Agora a validade da v2 entra ANTES de escolher a mais nova; o instalador continua conferindo; e sem nenhuma válida mais nova, a
// resposta traz a mensagem específica.
const EDGE = join(__dirname, '..', '..', '..', 'edge');

describe('EDGE-R1-106 — a assinatura vencida sai da escolha da versão', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const agora = Date.now();
  const H = 3_600_000;
  const T = '7d1d3c0e-1f6a-4c51-9a55-1a2b3c4d5e6f';

  function publicacao(versao: string, expiraEm: string, o: Partial<ReleaseLinha> = {}): ReleaseLinha {
    const url = `https://storage.teste/regem-edge-${versao}.zip`;
    const sha = 'c'.repeat(64);
    return {
      versao,
      url,
      sha256: sha,
      assinatura: 's1',
      assinatura_v2: sign(null, Buffer.from(mensagemV2(versao, sha, url, expiraEm)), privateKey).toString('base64'),
      expira_em: expiraEm,
      notas: `notas da ${versao}`,
      percentual: 100,
      lojas_piloto: [],
      pausado: false,
      recolhido: false,
      publicado_em: new Date(agora - 2 * H).toISOString(),
      ...o,
    };
  }
  const vencida = publicacao('1.32.3', new Date(agora - 1 * H).toISOString());
  const valida = publicacao('1.32.2', new Date(agora + 24 * H).toISOString());

  /** O verificador do instalador, como o atualizar.ps1 o chama (v2: versão, sha, url, assinatura v2, validade). */
  const instalador = (r: { ultima: string; sha256: string; url: string; assinaturaV2: string; expiraEm: string }) =>
    spawnSync(process.execPath, [join(EDGE, 'verify-update.mjs'), r.ultima, r.sha256, r.url, r.assinaturaV2, r.expiraEm], {
      env: { ...process.env, EDGE_UPDATE_PUBLIC_KEY: pub },
      encoding: 'utf8',
    }).status;

  function servico(rels: ReleaseLinha[]) {
    (EdgeService as any).cacheReleases = null;
    return new EdgeService({ execute: async () => ({ rows: rels }) } as any);
  }

  afterAll(() => {
    (EdgeService as any).cacheReleases = null;
  });

  it('cenário do auditor: a 1.32.3 vencida há 1 h e a 1.32.2 válida — a loja na 1.32.1 recebe a 1.32.2, que o instalador aceita', async () => {
    const r: any = await servico([vencida, valida]).atualizacao('1.32.1', T);
    expect(r).toMatchObject({ atualizar: true, ultima: '1.32.2', url: valida.url, assinaturaV2: valida.assinatura_v2 }); // antes: 1.32.3
    expect(r.expiraEm).toBe(new Date(valida.expira_em as string).toISOString());
    // O instalador confere o que a nuvem mandou: 0 (válida). A 1.32.3 daria 3 (vencida) — a verificação dele continua de pé.
    expect(instalador(r)).toBe(0);
    expect(
      instalador({ ultima: '1.32.3', sha256: vencida.sha256, url: vencida.url, assinaturaV2: vencida.assinatura_v2!, expiraEm: vencida.expira_em as string }),
    ).toBe(3);
    // A resposta conta qual ficou de fora; a mensagem de "nada válido" não aparece (há a 1.32.2).
    expect(r.assinaturaVencida).toEqual({ versao: '1.32.3', expiraEm: new Date(vencida.expira_em as string).toISOString() });
    expect(r.aviso).toBeNull();
  });

  it('nenhuma publicação mais nova com assinatura válida: sem oferta, com a mensagem específica', async () => {
    const r: any = await servico([vencida]).atualizacao('1.32.1', T);
    expect(r).toMatchObject({ atualizar: false, ultima: '1.32.1' }); // antes: atualizar=true para um pacote que o instalador recusa
    expect(r.assinaturaVencida).toMatchObject({ versao: '1.32.3' });
    expect(r.aviso).toBe(
      'A versão 1.32.3 está publicada, mas a assinatura dela venceu — a distribuição precisa assinar de novo. ' +
        'Nenhuma outra versão mais nova está liberada com assinatura válida.',
    );
    // A loja que já está na versão vencida (ou acima) não recebe aviso nenhum.
    const naMesma: any = await servico([vencida]).atualizacao('1.32.3', T);
    expect(naMesma).toMatchObject({ atualizar: false, assinaturaVencida: null, aviso: null });
    // A vencida que a loja nem receberia (pausada, recolhida, fora do percentual) não conta.
    for (const o of [{ pausado: true }, { recolhido: true }, { percentual: 0 }]) {
      const r2: any = await servico([{ ...vencida, ...o }]).atualizacao('1.32.1', T);
      expect([o, r2.assinaturaVencida, r2.aviso]).toEqual([o, null, null]);
    }
  });

  it('a conta é a do verificador: validade passada, no instante exato ou ilegível = vencida; sem a v2, nada vence', () => {
    expect(assinaturaVencida(vencida, agora)).toBe(true);
    expect(assinaturaVencida(valida, agora)).toBe(false);
    expect(assinaturaVencida({ ...valida, expira_em: new Date(agora).toISOString() }, agora)).toBe(true);
    expect(assinaturaVencida({ ...valida, expira_em: 'amanha' }, agora)).toBe(true);
    expect(assinaturaVencida({ ...vencida, assinatura_v2: null }, agora)).toBe(false); // só v1: o script segue pela v1
    expect(assinaturaVencida({ ...valida, expira_em: null }, agora)).toBe(false);
    // Na escolha: a mais nova VÁLIDA; a vencida mais nova fica registrada à parte.
    expect(escolherRelease([vencida, valida], T, agora)?.versao).toBe('1.32.2');
    expect(escolherRelease([vencida], T, agora)).toBeNull();
    expect(releaseComAssinaturaVencida([vencida, valida], T, '1.32.1', valida, agora)?.versao).toBe('1.32.3');
    expect(releaseComAssinaturaVencida([vencida, valida], T, '1.32.3', null, agora)).toBeNull();
  });
});
