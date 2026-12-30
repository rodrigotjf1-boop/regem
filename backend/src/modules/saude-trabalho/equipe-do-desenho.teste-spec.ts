import type { LojaDosPrazos } from '../prazos-pessoas/linhas-dos-prazos';
import { contaDaPessoa, mesmaPeca, treinosFeitos, type Exame, type OQueVale, type PecaEntregue, type PessoaDaSaude, type TreinoFeito } from './contas-da-saude';
import { AJUSTE_DE_FABRICA, DE_FABRICA, ehMaquina, type Grupo, type MotivoDaTroca } from './regras-da-saude';
import type { Maquina } from './no-titulo';
import type { EntregaLida, ExameLido, PessoaLida, QuemSaiu, TreinoLido } from './saude-trabalho.leitura';

// AS 16 PESSOAS DO DESENHO (`PES`, no script de `mockups/regem-saude-e-seguranca.html`), na forma que as contas pedem: nomes inventados,
// as datas dele e o "hoje" dele. Quem usa: a prova das contas, a da tela e a do aviso, a spec com banco e as respostas gravadas do roteiro
// de tela. No fim do arquivo, as mesmas pessoas como a leitura do banco as entrega.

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

// ─── Como a leitura do banco as entrega ──────────────────────────────────────

export const EM = new Date('2027-01-22T15:00:00Z');
const FUSO = 'America/Sao_Paulo';
const lojaDoDesenho = (l: PessoaDoDesenho['loja'], hoje = HOJE_DO_DESENHO): LojaDosPrazos => ({
  id: l, nome: l === 'centro' ? 'Loja Centro' : 'Loja Norte', hoje, feriados: new Map(), feriadosDaCidade: [],
});

export type Resto = Partial<Omit<PessoaLida, 'p' | 'conta'>>;
export function lida(p: PessoaDoDesenho, resto: Resto = {}, v: OQueVale = V_DO_DESENHO): PessoaLida {
  const exames = resto.exames ?? p.exames.map((e, i): ExameLido => ({ ...e, id: `${p.id}-e${i}`, deOnde: 'aqui', por: 'Presidente', em: EM }));
  const treinos =
    resto.treinos ??
    p.treinos.map((t, i): TreinoLido => ({
      id: `${p.id}-t${i}`, treino: t.treino, como: t.treino === 'extintor' ? 'leitura' : 'pratica', dia: t.dia, ensinou: t.treino === 'extintor' ? null : 'Rafael',
      licao: t.treino === 'extintor' ? 1 : null, ordem: t.ordem, por: 'Marina', em: EM, confirmadoEm: t.confirmado ? new Date(`${t.dia}T15:00:00Z`) : null,
      confirmadoComo: t.confirmado ? 'celular' : null, papel: null,
    }));
  const entregas =
    resto.entregas ??
    p.pecas.map((x, i): EntregaLida => ({
      id: `${p.id}-p${i}`, peca: x.peca, chave: mesmaPeca(x.peca), protecao: true, ca: '12345', dia: x.dia, quantidade: 1, trocaMotivo: null, trocar: x.trocar, por: 'Marina', em: EM,
      confirmadoEm: x.confirmada ? EM : null, confirmadoComo: x.confirmada ? 'celular' : null, papel: null,
    }));
  return {
    p, conta: contaDaPessoa(p, v), loja: lojaDoDesenho(p.loja, v.hoje), lojaDoCadastro: p.loja, fuso: FUSO, nivel: 'execucao', funcaoId: `f-${p.funcao}`, temTelefone: true, voltouDe: null,
    sai: null, mudanca: p.mudanca ? { id: `${p.id}-m`, dia: p.mudanca.dia, funcaoId: 'f-nova', por: 'Presidente', em: EM } : null, marcacao: null, nomeada: null,
    usos: p.usou && ehMaquina(p.usou.treino) && !treinosFeitos(p).has(p.usou.treino) ? [{ treino: p.usou.treino as Maquina, dia: p.usou.dia }] : [], versao: 'v',
    ...resto, exames, treinos, entregas,
  };
}
/** Quem saiu, com estes exames. */
export const saiuDaEquipe = (exames: ExameLido[], saiuEm = '2027-02-19', resto: Partial<QuemSaiu> = {}): QuemSaiu => ({
  id: 'x', nome: 'Otávio', nivel: 'execucao', loja: lojaDoDesenho('centro'), lojaDoCadastro: 'centro', fuso: FUSO, saiuEm, exames, versao: 'v', ...resto,
});
export const feitoEm = (dia: string, tipo: ExameLido['tipo'] = 'rotina'): ExameLido => ({ ...exame(dia, { tipo }), id: `e-${dia}`, deOnde: 'aqui', por: 'Presidente', em: EM });
