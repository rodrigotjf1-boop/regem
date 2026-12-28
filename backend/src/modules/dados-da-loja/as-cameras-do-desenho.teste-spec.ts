import { HOJE, LojaDeTeste } from './a-loja-de-teste.teste-spec';
import { Lugar, LugarDaPlaca } from './cameras.regras';
import type { MudarCamerasDto } from './dto/cameras.dto';
import { noDesenho } from './prototipo.teste-spec';

// SÓ PARA AS SPECS das câmeras com Postgres: as duas lojas do protótipo, gravadas pela porta de verdade com o que o desenho diz de cada uma.

type DoDesenho = { cams: [string, string, string, string][]; veem: string[]; dias: number; som: boolean; placas: [string, string][]; conf: string };
const LUGAR: Record<string, Lugar> = { Salão: 'salao', Caixa: 'caixa', Corredor: 'corredor', Estoque: 'estoque', Cozinha: 'cozinha', 'Porta dos fundos': 'fundos' };
const PLACA: Record<string, LugarDaPlaca> = { 'Na entrada': 'entrada', 'Na porta dos fundos': 'fundos' };

/** A Loja Norte, com quatro coisas para acertar, e a Loja Centro, com uma. Só vale onde ninguém respondeu ainda. */
export async function semearAsCameras(l: LojaDeTeste): Promise<void> {
  const outroPaulo = await l.equipe('Paulo Dias', null);
  const QUEM: Record<string, MudarCamerasDto['quem'][number]> = {
    você: { papel: 'equipe', colaboradorId: l.paulo.colaboradorId }, Paulo: { papel: 'equipe', colaboradorId: outroPaulo }, Marina: { papel: 'equipe', colaboradorId: l.marina.colaboradorId },
    'o técnico que instalou': { papel: 'instalou' },
  };
  const CAM = noDesenho<Record<'norte' | 'centro', DoDesenho>>('CAM');
  for (const [k, lojaId] of [['norte', l.NORTE], ['centro', l.CENTRO]] as const) {
    const d = CAM[k];
    const corpo: MudarCamerasDto = {
      lojaId, versao: 0, tem: true,
      // "Pega a porta do vestiário" entra sem a marca: o servidor lê o texto e marca a câmera para virar.
      cameras: d.cams.map(([nome, mostra]) => ({ lugar: LUGAR[nome], mostra, pegaPorta: false })), quem: d.veem.map((v) => QUEM[v]),
      placas: d.placas.map(([onde, postaEm]) => ({ lugar: PLACA[onde], postaEm })), guardaDias: d.dias, som: d.som, avisoDocumentoId: null,
    };
    await l.cameras.mudar(l.paulo, null, corpo, HOJE);
    await l.q(`update dados_camera_loja set conferida_em = $2 where unidade_id = $1`, [lojaId, d.conf]);
  }
}
