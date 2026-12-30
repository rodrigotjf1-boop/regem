// CLIENTE DA PARTE "LOJA" DA SAÚDE E SEGURANÇA (`backend/src/modules/saude-trabalho/dto/loja.dto.ts`; mig 642). As mesmas regras do
// `api-saude-trabalho.ts`: os corpos levam só os campos que a porta lê, a loja vai no endereço, e o `pedido` é a chave do toque.
import { arquivoDa, comConsulta, enviar, pedir, type Toque } from './api-saude-trabalho';
import type { PinDaPagina } from './mister-link';
import type { AnotadoNaLoja, DecisaoDoTexto, DisseDaSaudeMental, LojaNaTela } from './saude-loja';

const BASE = '/saude-trabalho/loja';
const na = (loja: string, ...partes: string[]): string => [BASE, ...[loja, ...partes].map(encodeURIComponent)].join('/');
const gravar = (caminho: string, corpo: unknown = {}) => enviar<AnotadoNaLoja>(caminho, corpo);
/** O que vai com um arquivo, se houver um. */
const comArquivo = (caminho: string, campos: Record<string, string>, arquivo: File | null) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, v);
  if (arquivo) f.append('arquivo', arquivo, arquivo.name);
  return pedir<AnotadoNaLoja>(caminho, { method: 'POST', body: f });
};

export const apiLoja = {
  /** Sem a loja, a do acesso ou a primeira. */
  ver: (loja?: string) => pedir<LojaNaTela>(comConsulta(BASE, { loja })),
  /** Que PIN a pessoa digita, com a frase secreta dela. */
  pin: () => pedir<PinDaPagina>(`${BASE}/pin`),

  programa: (loja: string, c: Toque & { feitoEm: string; saudeMental: DisseDaSaudeMental }, papel: File | null) => comArquivo(na(loja, 'programa'), { ...c }, papel),
  desfazerPrograma: (loja: string, id: string) => gravar(na(loja, 'programa', id, 'desfazer')),

  acao: (loja: string, c: { oQue: string; quem: string; ate: string; pedido: string }) => gravar(na(loja, 'acoes'), c),
  acaoFeita: (loja: string, id: string, dia: string, foto: File | null) => comArquivo(na(loja, 'acoes', id, 'feita'), { dia }, foto),
  tirarAcao: (loja: string, id: string) => gravar(na(loja, 'acoes', id, 'desfazer')),
  foto: (loja: string, id: string) => arquivoDa(na(loja, 'fotos', id), 'foto'),

  nomear: (loja: string, c: Toque & { pessoa: string; de: string; pin: string }) => gravar(na(loja, 'nomeacao'), c),
  treinoDaPrevencao: (loja: string, id: string, dia: string) => gravar(na(loja, 'nomeacao', id, 'treino'), { dia }),
  desfazerNomeacao: (loja: string, id: string) => gravar(na(loja, 'nomeacao', id, 'desfazer')),

  pedirFoto: (loja: string) => gravar(na(loja, 'saida', 'foto')),
  saidaTodoDia: (loja: string, ligado: boolean) => gravar(na(loja, 'saida', 'todo-dia'), { ligado }),
  vistoria: (loja: string) => gravar(na(loja, 'vistoria')),
  publicar: (loja: string, c: Toque) => gravar(na(loja, 'mural'), c),
  lembrar: (loja: string, id: string) => gravar(na(loja, 'mural', id, 'lembrar')),

  /** Sem a hora, é agora. */
  entraram: (loja: string, c: { quem: string[]; hora?: string; pedido: string }) => gravar(na(loja, 'camara'), c),
  sairam: (loja: string, id: string) => gravar(na(loja, 'camara', id, 'sairam')),

  decidirTexto: (loja: string, id: string, decisao: DecisaoDoTexto) => gravar(na(loja, 'textos', id), { decisao }),
};
