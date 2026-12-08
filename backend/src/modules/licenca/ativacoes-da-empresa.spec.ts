import { gravidadeDoServidor, servidorParaATela, type ServidorDaEmpresa } from './ativacoes-da-empresa';
import * as saudeDoServidor from './saude-do-servidor';
import { verificacoesDaSaude as verificacoesDaTela } from '../../../../frontend/src/lib/servidor-local';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As funções novas por `as any`: a prova no código antigo roda este mesmo arquivo (lá a régua do servidor não existe).
const { saudeDoLojista } = saudeDoServidor;
const verificacoesDaSaude: (srv: any, agoraMs: number) => { nome: string; estado: string }[] = (saudeDoServidor as any).verificacoesDaSaude;

// EDGE-R1-104 (auditoria do Edge, PDF 345cb252): a visão da rede (a tela "Servidor local" sem a loja, o Mister) escolhe o servidor
// que mais pede atenção. A conta do servidor não olhava o disco abaixo de 2 GB nem a cópia com mais de 48 h — que a TELA marca —, e
// com duas lojas online a escolha caía na batida mais antiga, escondendo a loja com pouco disco e a cópia atrasada. Agora a escolha
// usa as MESMAS verificações da tela (V74): este spec compara as duas regras caso a caso.
describe('EDGE-R1-104 — a visão da rede escolhe pela mesma régua de atenção da tela', () => {
  const agora = Date.parse('2026-12-07T15:00:00.000Z');
  const ha = (ms: number) => new Date(agora - ms).toISOString();
  const MIN = 60_000;
  const H = 3_600_000;

  function linha(o: { id: string; discoMb: number | null; copiaHa: number | null; batidaHa: number; online?: boolean; backup?: any; saude?: any }): ServidorDaEmpresa {
    const copia = o.copiaHa === null ? null : { em: ha(o.copiaHa), mb: 512 };
    return {
      ativacaoId: o.id,
      status: 'ativado',
      travaAtiva: false,
      metodo: null,
      temTotp: false,
      instalado: true,
      ativacaoAte: null,
      contaAte: null,
      unidadeId: null,
      versao: '1.32.1',
      ultimoSync: ha(o.batidaHa),
      discoLivreMb: o.discoMb,
      saude: {
        fimDeCicloEm: ha(o.batidaHa),
        backup: o.backup ?? { ok: true, em: copia?.em ?? ha(2 * H), mb: 512, copia, problema: copia ? null : 'nenhum' },
        ...(o.saude ?? {}),
      },
      recebidoEm: ha(o.batidaHa),
      online: o.online ?? true,
    };
  }

  it('cenário do auditor: A (12.000 MB, cópia de 1 h) e B (256 MB, cópia de 96 h), a batida de A 1 min antes — a visão mostra B', () => {
    const A = linha({ id: 'A', discoMb: 12_000, copiaHa: 1 * H, batidaHa: 2 * MIN });
    const B = linha({ id: 'B', discoMb: 256, copiaHa: 96 * H, batidaHa: 1 * MIN });
    // A tela, com a leitura de cada uma: B pede atenção no espaço e na cópia; A está em dia.
    const naTela = (l: ServidorDaEmpresa) => {
      const s = saudeDoLojista(l.saude, l.discoLivreMb, { medidoEm: l.saude.fimDeCicloEm, agoraMs: agora });
      return verificacoesDaTela({ ...s, instalado: true, online: l.online }, agora, agora)
        .filter((v) => v.estado === 'atencao')
        .map((v) => v.nome);
    };
    expect(naTela(A)).toEqual([]);
    expect(naTela(B)).toEqual(['Backup', 'Espaço livre']);
    // A conta do servidor: antes, zero para as duas.
    expect(gravidadeDoServidor(A, agora)).toBe(0);
    expect(gravidadeDoServidor(B, agora)).toBe(4);
    // A escolha: antes, A (o empate caía na batida mais antiga).
    expect(servidorParaATela([A, B], false, agora)?.ativacaoId).toBe('B');
    expect(servidorParaATela([B, A], false, agora)?.ativacaoId).toBe('B');
    // Só o disco baixo, ou só a cópia velha, já basta.
    const soDisco = linha({ id: 'C', discoMb: 2047, copiaHa: 1 * H, batidaHa: 1 * MIN });
    const soCopia = linha({ id: 'D', discoMb: 12_000, copiaHa: 49 * H, batidaHa: 1 * MIN });
    expect(servidorParaATela([A, soDisco], false, agora)?.ativacaoId).toBe('C');
    expect(servidorParaATela([A, soCopia], false, agora)?.ativacaoId).toBe('D');
    // O corte é o da tela: 2.048 MB e 48 h ainda não pedem atenção (empate → a batida mais antiga, como antes).
    const noCorte = linha({ id: 'E', discoMb: 2048, copiaHa: 48 * H, batidaHa: 1 * MIN });
    expect(gravidadeDoServidor(noCorte, agora)).toBe(0);
    expect(servidorParaATela([noCorte, A], false, agora)?.ativacaoId).toBe('A');
    // Com a loja escolhida, continua o servidor dela (a primeira linha).
    expect(servidorParaATela([A, B], true, agora)?.ativacaoId).toBe('A');
  });

  it('o servidor offline continua pesando mais que disco e cópia juntos', () => {
    const B = linha({ id: 'B', discoMb: 256, copiaHa: 96 * H, batidaHa: 1 * MIN });
    const fora = linha({ id: 'F', discoMb: 12_000, copiaHa: 1 * H, batidaHa: 20 * MIN, online: false });
    expect(servidorParaATela([B, fora], false, agora)?.ativacaoId).toBe('F');
  });

  it('V74: a verificação do servidor é a MESMA da tela em todas as combinações (online, disco, cópia, medição, manutenção)', () => {
    const backups: Record<string, any> = {
      nunca: null,
      recente: { ok: true, em: ha(1 * H), mb: 512, copia: { em: ha(1 * H), mb: 512 }, problema: null },
      '47h': { ok: true, em: ha(47 * H), mb: 512, copia: { em: ha(47 * H), mb: 512 }, problema: null },
      '49h': { ok: true, em: ha(49 * H), mb: 512, copia: { em: ha(49 * H), mb: 512 }, problema: null },
      falhou: { ok: false, em: ha(2 * H), copia: { em: ha(30 * H), mb: 512 }, problema: 'falhou' },
      ausente: { ok: true, em: ha(2 * H), copia: null, problema: 'ausente' },
      vazio: { ok: true, em: ha(2 * H), copia: null, problema: 'vazio' },
      ilegivel: { ok: true, em: ha(2 * H), copia: { em: ha(30 * H), mb: 512 }, problema: 'ilegivel' },
      antigo: { ok: true, em: ha(3 * H), mb: 400 }, // daemon antigo: só o resultado da execução
      antigoFalhou: { ok: false, em: ha(3 * H), erro: 'x' },
    };
    const discos = [null, 0, 256, 2047, 2048, 12_000, '', '4096'];
    const medicoes = [ha(1 * MIN), ha(11 * MIN), null];
    let casos = 0;
    for (const online of [true, false])
      for (const [nomeB, bk] of Object.entries(backups))
        for (const disco of discos)
          for (const medidoEm of medicoes)
            for (const manut of [false, true]) {
              const s = saudeDoLojista({ backup: bk, bancoFalhasChecksum: manut ? 1 : 0 }, disco, { medidoEm, agoraMs: agora });
              const srv = { ...s, instalado: true, online };
              const servidor = verificacoesDaSaude(srv, agora).map((v) => `${v.nome}=${v.estado}`);
              const tela = verificacoesDaTela(srv, agora, agora).map((v) => `${v.nome}=${v.estado}`);
              expect([online, nomeB, disco, medidoEm, manut, servidor]).toEqual([online, nomeB, disco, medidoEm, manut, tela]);
              casos++;
            }
    expect(casos).toBe(2 * 10 * 8 * 3 * 2);
  });
});
