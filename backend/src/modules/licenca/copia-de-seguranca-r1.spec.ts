import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as saudeDoServidor from './saude-do-servidor';
import { verificacoesDaSaude as verificacoesDaTela } from '../../../../frontend/src/lib/servidor-local';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Laterais do integrador na auditoria do Edge (PDF 345cb252), depois de juntar a frente G (o backup conferido, EDGE-R1-85/86/122)
// com a K (a régua da tela repetida no servidor, EDGE-R1-104):
//  • Z-L4 — a régua do servidor (`verificacoesDaSaude` de `saude-do-servidor.ts`) não conhecia a cópia sem a soma de integridade: a
//    tela diz "sem medição", o servidor dizia "em dia" (a visão da rede e a gravidade erravam por ela). Os motivos novos
//    (`corrompida`, `nao_verificada`) entram na lista, como na tela.
//  • Z-L5 — o Mister contava ao presidente a cópia de segurança (`servidor_e_incidentes`) só pelo `ok` da última execução: a cópia
//    de 72 h, o servidor sem notícia há horas e a cópia sem a soma saíam "em dia" enquanto a tela pedia atenção. Agora pela mesma
//    régua (V74).
// As funções são lidas pelo módulo para este spec rodar também contra os arquivos antigos (a prova no antigo, V137).
const { saudeDoLojista } = saudeDoServidor;
const verificacoesDaSaude: (srv: any, agoraMs: number) => { nome: string; estado: string }[] = (saudeDoServidor as any).verificacoesDaSaude;
const paraOMister = (srv: any, agoraMs: number) => (saudeDoServidor as any).copiaDeSegurancaParaOMister(srv, agoraMs);

const agora = Date.parse('2026-12-08T15:00:00.000Z');
const MIN = 60_000;
const H = 3_600_000;
const ha = (ms: number) => new Date(agora - ms).toISOString();

/** O que a rota da tela (e a do Mister) devolve: `online` + o `saudeDoLojista` com a leitura de agora. */
const servidor = (backup: any, medidoEm: string | null = ha(1 * MIN)) => ({
  ...saudeDoLojista({ backup }, 12_000, { medidoEm, agoraMs: agora }),
  instalado: true,
  online: true,
});
const backupNoServidor = (srv: any) => verificacoesDaSaude(srv, agora).find((v) => v.nome === 'Backup')?.estado;
const backupNaTela = (srv: any) => verificacoesDaTela(srv, agora, agora).find((v) => v.nome === 'Backup')?.estado;

// As cópias que o daemon da frente G manda (o marcador do backup): conferida pela soma, sem a soma (de antes dela), corrompida (não
// casa com a soma) e não verificada (o pg_restore não a conferiu) — e as de antes da G.
const COPIAS: Record<string, any> = {
  conferida: { ok: true, em: ha(1 * H), mb: 512, copia: { em: ha(1 * H), mb: 512, integridade: 'conferida', verificadaEm: ha(1 * H) }, problema: null },
  semSoma: { ok: true, em: ha(1 * H), mb: 512, copia: { em: ha(1 * H), mb: 512, integridade: 'sem_soma' }, problema: null },
  semSoma49h: { ok: true, em: ha(49 * H), mb: 512, copia: { em: ha(49 * H), mb: 512, integridade: 'sem_soma' }, problema: null },
  corrompida: { ok: false, em: ha(2 * H), copia: { em: ha(30 * H), mb: 512, integridade: 'conferida', verificadaEm: ha(30 * H) }, problema: 'corrompida' },
  corrompidaSemCopia: { ok: false, em: ha(2 * H), copia: null, problema: 'corrompida' },
  naoVerificada: { ok: false, em: ha(2 * H), copia: { em: ha(30 * H), mb: 512, integridade: 'conferida', verificadaEm: ha(30 * H) }, problema: 'nao_verificada' },
  recente: { ok: true, em: ha(1 * H), mb: 512, copia: { em: ha(1 * H), mb: 512 }, problema: null },
  '72h': { ok: true, em: ha(72 * H), mb: 512, copia: { em: ha(72 * H), mb: 512 }, problema: null },
  falhou: { ok: false, em: ha(2 * H), copia: { em: ha(30 * H), mb: 512 }, problema: 'falhou' },
  antigo: { ok: true, em: ha(3 * H), mb: 400 }, // daemon antigo: só o resultado da execução
  antigoFalhou: { ok: false, em: ha(3 * H), erro: 'x' },
  nunca: null,
};
const MEDICOES = [ha(1 * MIN), ha(11 * MIN), ha(3 * H), null];
const SITUACAO: Record<string, string> = { em_dia: 'em dia', atencao: 'pede atenção', sem_medicao: 'sem medição' };

describe('Z-L4 — a régua do servidor conhece os estados novos da cópia (frente G)', () => {
  it('a cópia sem a soma é "sem medição"; corrompida, não verificada e a sem soma com mais de 48 h pedem atenção', () => {
    expect(backupNoServidor(servidor(COPIAS.semSoma))).toBe('sem_medicao');
    expect(backupNoServidor(servidor(COPIAS.conferida))).toBe('em_dia');
    expect(backupNoServidor(servidor(COPIAS.corrompida))).toBe('atencao');
    expect(backupNoServidor(servidor(COPIAS.naoVerificada))).toBe('atencao');
    expect(backupNoServidor(servidor(COPIAS.semSoma49h))).toBe('atencao');
  });

  it('V74: a verificação Backup do servidor é a da tela com as cópias da frente G, em toda medição', () => {
    let casos = 0;
    for (const [nome, copia] of Object.entries(COPIAS))
      for (const medidoEm of MEDICOES) {
        const srv = servidor(copia, medidoEm);
        expect([nome, medidoEm, backupNoServidor(srv)]).toEqual([nome, medidoEm, backupNaTela(srv)]);
        casos++;
      }
    expect(casos).toBe(12 * 4);
  });
});

describe('Z-L5 — a cópia de segurança que o Mister conta ao presidente segue a régua da tela', () => {
  it('a cópia de 72 h, o servidor sem notícia, a cópia sem a soma e a corrompida não saem "em dia"', () => {
    expect(paraOMister(servidor(COPIAS['72h']), agora)).toEqual({ emDia: false, situacao: 'pede atenção', haHoras: 72 });
    expect(paraOMister(servidor(COPIAS.recente, ha(3 * H)), agora)).toEqual({ emDia: false, situacao: 'pede atenção', haHoras: 1 });
    expect(paraOMister(servidor(COPIAS.semSoma), agora)).toEqual({ emDia: false, situacao: 'sem medição', haHoras: 1 });
    expect(paraOMister(servidor(COPIAS.corrompidaSemCopia), agora)).toEqual({ emDia: false, situacao: 'pede atenção', haHoras: null });
  });

  it('a cópia recente conferida e a do daemon antigo seguem "em dia"; sem nenhuma cópia conhecida, pede atenção', () => {
    expect(paraOMister(servidor(COPIAS.conferida), agora)).toEqual({ emDia: true, situacao: 'em dia', haHoras: 1 });
    expect(paraOMister(servidor(COPIAS.antigo), agora)).toEqual({ emDia: true, situacao: 'em dia', haHoras: 3 });
    expect(paraOMister(servidor(null), agora)).toEqual({ emDia: false, situacao: 'pede atenção', haHoras: null });
    // O formato que o teste do Mister monta (sem `medicao`, sem a data da cópia): a cópia de 3 h segue "em dia".
    expect(paraOMister({ instalado: true, online: true, backup: { ok: true, horas: 3 }, precisaManutencao: false }, agora)).toEqual({
      emDia: true,
      situacao: 'em dia',
      haHoras: 3,
    });
  });

  it('V74: "em dia" para o Mister é a verificação Backup da tela em dia, em todas as cópias e medições', () => {
    let casos = 0;
    for (const [nome, copia] of Object.entries(COPIAS))
      for (const medidoEm of MEDICOES) {
        const srv = servidor(copia, medidoEm);
        const tela = backupNaTela(srv) as string;
        const m = paraOMister(srv, agora);
        expect([nome, medidoEm, m.emDia, m.situacao]).toEqual([nome, medidoEm, tela === 'em_dia', SITUACAO[tela]]);
        casos++;
      }
    expect(casos).toBe(12 * 4);
  });

  it('o Mister monta a cópia de segurança pela régua comum, nunca pelo `ok` da última execução', () => {
    const fonte = readFileSync(join(__dirname, '..', 'mister', 'mister-ferramentas.service.ts'), 'utf8');
    expect(fonte).toMatch(/copiaDeSeguranca:\s*copiaDeSegurancaParaOMister\(/);
    expect(fonte).not.toMatch(/emDia:\s*!!s\.backup\.ok/);
  });
});
