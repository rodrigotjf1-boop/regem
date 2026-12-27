import { AJUSTE_DE_FABRICA, DE_FABRICA, type Grupo, type MotivoDaTroca } from './regras-da-saude';
import type { Exame, OQueVale, PecaEntregue, PessoaDaSaude, TreinoFeito } from './contas-da-saude';

// AS 16 PESSOAS DO DESENHO (`PES`, no script de `mockups/regem-saude-e-seguranca.html`), na forma que as contas pedem: nomes inventados,
// as datas dele e o "hoje" dele. Quem usa: a prova das contas, a spec com banco e as respostas gravadas do roteiro de tela.

export const HOJE_DO_DESENHO = '2027-02-23';
export const V_DO_DESENHO: OQueVale = { hoje: HOJE_DO_DESENHO, ajuste: AJUSTE_DE_FABRICA, pede: DE_FABRICA };

export interface PessoaDoDesenho extends PessoaDaSaude {
  loja: 'centro' | 'norte';
}

let ordem = 0;
export const exame = (dia: string, resto: Partial<Exame> = {}): Exame => ({ dia, tipo: 'rotina', pode: true, grupo: null, ordem: ++ordem, ...resto });
export const treino = (qual: TreinoFeito['treino'], dia: string, confirmado = true): TreinoFeito => ({ treino: qual, dia, confirmado, ordem: ++ordem });
export const peca = (nome: string, dia: string, confirmada = true, trocar: PecaEntregue['trocar'] = null): PecaEntregue => ({ peca: nome, dia, confirmada, trocar });
/** Tudo o que o grupo pede, entregue num dia só. `sem`: a peça que a pessoa ainda não confirmou. */
export const kit = (grupo: Grupo, dia: string, sem?: string): PecaEntregue[] => DE_FABRICA[grupo].equipamento.map((x) => peca(x, dia, x !== sem));

interface DoDesenho {
  exame: string;
  fogo: string | null;
  moedor?: string;
  pecas: PecaEntregue[];
  usou?: string;
  fora?: [saiu: string, dias: number];
  muda?: [dia: string, para: string, grupo: Grupo];
}
const p = (loja: PessoaDoDesenho['loja'], id: string, nome: string, funcao: string, grupo: Grupo, d: DoDesenho): PessoaDoDesenho => ({
  loja, id, nome, funcao, grupo, pecas: d.pecas,
  exames: [exame(d.exame, { grupo })],
  treinos: [...(d.fogo ? [treino('extintor', d.fogo)] : []), ...(d.moedor ? [treino('moedor', d.moedor)] : [])],
  usou: d.usou ? { treino: 'moedor', dia: d.usou } : null,
  afastamentos: d.fora ? [{ primeiroDia: d.fora[0], dias: d.fora[1] }] : [],
  mudanca: d.muda ? { dia: d.muda[0], para: d.muda[1], grupo: d.muda[2] } : null,
});
const trocar = (motivo: MotivoDaTroca, desde: string): PecaEntregue['trocar'] => ({ motivo, desde });

export const EQUIPE_DO_DESENHO: PessoaDoDesenho[] = [
  p('centro', 'bia', 'Bia', 'Auxiliar de cozinha', 'cozinha', { exame: '2026-11-03', fogo: '2026-11-04', pecas: kit('cozinha', '2026-11-04') }),
  p('centro', 'teo', 'Téo', 'Chapeiro', 'cozinha', { exame: '2026-08-19', fogo: '2026-06-10', usou: '2027-02-21', pecas: kit('cozinha', '2026-03-02') }),
  p('centro', 'rafael', 'Rafael', 'Cozinheiro', 'cozinha', {
    exame: '2026-08-19', fogo: '2026-06-10', moedor: '2026-03-18', pecas: [...kit('cozinha', '2026-03-02'), peca('Luva de aço', '2026-10-28')],
  }),
  p('centro', 'ana', 'Ana', 'Cozinheira', 'cozinha', {
    exame: '2026-08-19', fogo: '2026-06-10', moedor: '2026-09-02', pecas: [...kit('cozinha', '2026-03-02'), peca('Luva de aço', '2026-10-28', true, trocar('furou', '2027-02-20'))],
  }),
  p('centro', 'nilo', 'Nilo', 'Entregador, de moto', 'moto', { exame: '2026-03-10', fogo: '2026-06-10', pecas: kit('moto', '2026-04-28') }),
  p('centro', 'dora', 'Dora', 'Auxiliar de limpeza', 'limpeza', { exame: '2026-03-10', fogo: '2026-06-10', pecas: kit('limpeza', '2026-03-11') }),
  p('centro', 'carla', 'Carla', 'Caixa', 'salao', { exame: '2025-06-04', fogo: '2026-06-10', pecas: kit('salao', '2026-03-02') }),
  p('centro', 'marina', 'Marina', 'Gerente', 'cozinha', { exame: '2026-08-19', fogo: '2026-06-10', pecas: kit('cozinha', '2026-03-02') }),
  p('norte', 'caique', 'Caíque', 'Auxiliar de cozinha', 'cozinha', { exame: '2026-10-02', fogo: '2026-07-08', fora: ['2027-01-21', 35], pecas: kit('cozinha', '2026-10-05') }),
  p('norte', 'igor', 'Igor', 'Atendente', 'salao', { exame: '2026-07-01', fogo: '2026-07-08', muda: ['2027-03-01', 'a chapa', 'cozinha'], pecas: kit('salao', '2026-07-08') }),
  p('norte', 'luana', 'Luana', 'Auxiliar de cozinha', 'cozinha', { exame: '2027-01-21', fogo: null, pecas: kit('cozinha', '2027-01-22', 'Bota antiderrapante') }),
  p('norte', 'diego', 'Diego', 'Chapeiro', 'cozinha', { exame: '2026-09-14', fogo: '2026-07-08', pecas: kit('cozinha', '2026-07-08') }),
  p('norte', 'bruna', 'Bruna', 'Cozinheira', 'cozinha', { exame: '2027-01-28', fogo: '2026-07-08', pecas: kit('cozinha', '2026-07-08') }),
  p('norte', 'sofia', 'Sofia', 'Cozinheira', 'cozinha', {
    exame: '2026-10-02', fogo: '2026-07-08', pecas: [...kit('cozinha', '2026-07-08'), peca('Casaco da câmara fria', '2026-10-09')],
  }),
  p('norte', 'fabio', 'Fábio', 'Garçom', 'salao', { exame: '2025-11-20', fogo: '2026-07-08', pecas: kit('salao', '2026-07-08') }),
  p('norte', 'paulo', 'Paulo', 'Gerente', 'cozinha', { exame: '2026-08-05', fogo: '2026-07-08', pecas: kit('cozinha', '2026-07-08') }),
];
export const doDesenho = (id: string): PessoaDoDesenho => EQUIPE_DO_DESENHO.find((x) => x.id === id)!;
