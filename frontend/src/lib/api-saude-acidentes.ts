// CLIENTE DOS ACIDENTES DE TRABALHO (`backend/src/modules/saude-trabalho/dto/acidente.dto.ts`; mig 642). As mesmas regras do
// `api-saude-trabalho.ts`. Nenhum corpo tem campo para o que o médico disse nem para a culpa, e o Regem não envia nada ao governo: `mandar`
// leva o texto ao contador, e o caso só fecha com o número que ele devolve.
import { arquivoDa, comConsulta, enviar, pedir, type Toque } from './api-saude-trabalho';
import type { AcaoDaCausa, AnotadoNoCaso, CasoNaTela, ListaDosAcidentes, PapelMandado, QuemPodeSer, RespostasDaFicha } from './saude-acidentes';

const BASE = '/saude-trabalho/acidentes';
const no = (caso: string, ...partes: string[]): string => [BASE, ...[caso, ...partes].map(encodeURIComponent)].join('/');
const gravar = (caminho: string, corpo: unknown = {}) => enviar<AnotadoNoCaso>(caminho, corpo);

export interface FiltroDosAcidentes { situacao?: string; loja?: string; busca?: string }
/** Só o que mudou vai: o ausente fica como está, e o nulo apaga a resposta. */
export type NaFicha = Partial<Pick<RespostasDaFicha, 'dia' | 'hora' | 'onde' | 'fazia' | 'viu' | 'parte' | 'atendida' | 'atendidaOnde' | 'atendidaHora' | 'equipamento'>>;

export const apiAcidentes = {
  listar: (f: FiltroDosAcidentes = {}) => pedir<ListaDosAcidentes>(comConsulta(BASE, { ...f })),
  /** Quem pode ter se machucado, para abrir o caso. */
  quem: (loja?: string) => pedir<QuemPodeSer>(comConsulta(`${BASE}/quem`, { loja })),
  ver: (id: string) => pedir<CasoNaTela>(no(id)),
  abrir: (c: { loja: string; pessoa: string; dia: string; hora?: string; pedido: string }) => gravar(BASE, c),

  ficha: (id: string, c: NaFicha & { versao: string }) => gravar(no(id, 'ficha'), c),
  mandarFoto: (id: string, arquivo: File) => {
    const f = new FormData();
    f.append('arquivo', arquivo, arquivo.name);
    return pedir<AnotadoNoCaso>(no(id, 'foto'), { method: 'POST', body: f });
  },
  foto: (id: string, foto: string) => arquivoDa(no(id, 'fotos', foto), 'foto-do-lugar'),
  tirarFoto: (id: string, foto: string) => gravar(no(id, 'fotos', foto, 'tirar')),
  /** Nulo: a pessoa não ficou fora, ou o que está no ponto é de outra coisa. */
  afastamento: (id: string, c: { afastamento: string | null; versao: string }) => gravar(no(id, 'afastamento'), c),

  mandar: (id: string, c: Toque & { texto: string; pessoas: string[]; pin: string }) => gravar(no(id, 'mandar'), c),
  /** O texto que foi, como a pessoa o conferiu. */
  papel: (id: string, papel: string) => pedir<PapelMandado>(no(id, 'papeis', papel)),
  numero: (id: string, c: { numero: string; dia: string; versao: string }) => gravar(no(id, 'numero'), c),
  desfazerNumero: (id: string) => gravar(no(id, 'numero', 'desfazer')),

  causa: (id: string, c: Toque & { oQueFalhou: string; acoes: AcaoDaCausa[] }) => gravar(no(id, 'causa'), c),
  desfazer: (id: string) => gravar(no(id, 'desfazer')),
};
