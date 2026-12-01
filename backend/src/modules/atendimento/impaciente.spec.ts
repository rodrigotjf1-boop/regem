import { TRIAGEM_PADRAO } from '../../common/triagem';
import { impacienteDaConversa, impacienteNaEntrada } from './impaciente';

// O CLIENTE IMPACIENTE (Q7) — a régua da TR-12 quando quem atende é o robô. A leitura dos ajustes da loja no banco está em
// `atendimento-fila-pg.spec.ts`.

const t0 = new Date('2026-12-01T23:00:00Z');
const seg = (s: number) => new Date(t0.getTime() + s * 1000);
const entrada = (s: number, texto = 'oi?') => ({ direcao: 'entrada' as const, texto, em: seg(s) });
const saida = (s: number) => ({ direcao: 'saida' as const, texto: 'Já vejo', em: seg(s) });

describe('o cliente impaciente (Q7)', () => {
  it('N mensagens seguidas sem resposta na janela (os ajustes da loja: 3 em 2 min no padrão); o áudio só com o ajuste ligado', () => {
    const tres = [saida(-100), entrada(-60), entrada(-30), entrada(-1)];
    expect(impacienteDaConversa(tres, t0, TRIAGEM_PADRAO)).toEqual({ seguidas: 3, audio: false });
    expect(impacienteDaConversa(tres, t0, { ...TRIAGEM_PADRAO, impacienteEmAudio: true })).toEqual({ seguidas: 3, audio: true });
    // duas não bastam; a resposta no meio recomeça a conta; a junção de 3 s conta como uma
    expect(impacienteDaConversa([entrada(-60), entrada(-30)], t0, TRIAGEM_PADRAO)).toBeNull();
    expect(impacienteDaConversa([entrada(-90), entrada(-60), saida(-40), entrada(-30), entrada(-1)], t0, TRIAGEM_PADRAO)).toBeNull();
    expect(impacienteDaConversa([entrada(-10), entrada(-9), entrada(-8)], t0, TRIAGEM_PADRAO)).toBeNull();
    // a loja que pede 2 em 1 min
    expect(impacienteDaConversa([entrada(-50), entrada(-20)], t0, { ...TRIAGEM_PADRAO, mensagensSeguidas: 2, janelaMin: 1 })).toEqual({ seguidas: 2, audio: false });
  });

  it('na entrada: sem mensagens seguidas nem lê os ajustes; a leitura que falha vale os padrões (o áudio desligado)', async () => {
    let leu = 0;
    const db = { execute: async () => (leu++, { rows: [] }) };
    expect(await impacienteNaEntrada(db, 'empresa', null, [entrada(-1)], t0)).toBeNull();
    expect(await impacienteNaEntrada(db, 'empresa', null, [], t0)).toBeNull();
    expect(leu).toBe(0);
    // sem linha de ajustes: os padrões (3 em 2 min, sem áudio)
    expect(await impacienteNaEntrada(db, 'empresa', null, [entrada(-60), entrada(-30), entrada(-1)], t0)).toEqual({ seguidas: 3, audio: false });
    expect(leu).toBe(1);
    const quebrado = { execute: async () => Promise.reject(new Error('sem banco')) };
    expect(await impacienteNaEntrada(quebrado, 'empresa', null, [entrada(-60), entrada(-30), entrada(-1)], t0)).toEqual({ seguidas: 3, audio: false });
  });
});
