import { sql } from 'drizzle-orm';
import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import { conflito, ehPresidente, linhas, proibido, type Executor } from '../contas-a-pagar/contas.comum';
import { ehSuporte, nomeDoAutor, type Autor } from '../dados-da-loja/dados.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços do papel de fiscal dividem: a chave que liga, quem está pedindo, as recusas com o motivo em `code` e "O que aconteceu".
// Nada de regra de negócio aqui (`fiscalizacao.regras.ts`), nem de frase da tela (`fiscalizacao.frases.ts`).

export {
  UUID, conflito, cortar, ehPresidente, linhas, listaPg, lojaDaEscrita, lojasVisiveis, naoAchei, proibido, recusar, repetiuChave, semTabela, type Executor, type Loja,
} from '../contas-a-pagar/contas.comum';
export { nomeDoAutor, type Autor } from '../dados-da-loja/dados.comum';

export const TEXTOS = {
  desligada: 'O controle dos papéis de fiscal ainda não está ligado nesta conta.',
  soPresidente: 'Só o presidente e o C&O fazem isto.',
  soDaLoja: 'Os papéis do fiscal são da loja. O suporte da DMS não vê nem mexe.',
  naoAchei: 'Papel não encontrado.',
  naoAcheiPonto: 'Não achei isto na lista da loja. Atualize a tela.',
  naoAcheiFoto: 'Foto não encontrada.',
  naoAcheiVisita: 'Não achei esta visita. Atualize a tela.',
  visitaAcabou: 'Esta visita já acabou.',
  visitaMudou: 'Esta visita mudou enquanto você olhava. Veja como ela está agora e tente de novo.',
  jaComecou: 'Esta visita já tinha começado, com outro órgão ou em outra loja. Atualize a tela.',
  jaAberta: 'Já há uma visita deste órgão aberta nesta loja.',
  digaQuemE: 'Escreva o nome ou a matrícula do fiscal.',
  escrevaAPergunta: 'Escreva o que ele perguntou.',
  perguntaJaAnotada: 'Esta pergunta já ficou anotada, com outro texto. Anote a mudança como uma nova.',
  muitasPerguntas: 'Esta visita já tem 40 perguntas anotadas, que é o máximo.',
  semFotoDaVisita: 'Tire a foto do que ele olhou.',
  muitasFotos: 'Esta visita já tem 40 fotos, que é o máximo.',
  apagueLa: 'Este papel já está guardado. Para apagar, use Vencimentos, na lista de papéis.',
  mudou: 'Este papel mudou enquanto você olhava. Veja como ele está agora e tente de novo.',
  ajustesMudaram: 'Os ajustes mudaram enquanto você olhava. Veja como estão agora e salve de novo.',
  naoCabe: 'Isto não cabe neste papel, do jeito que ele está agora.',
  faltaConferir: 'Falta conferir o papel antes. Abra o arquivo e guarde com as datas.',
  jaConferido: 'Este papel já foi conferido.',
  faltaEntregar: 'Anote primeiro a entrega, com o protocolo.',
  jaEntregue: 'A entrega deste papel já está anotada.',
  jaEncerrado: 'Este papel já está encerrado.',
  semPapel: 'O fiscal não deixou papel: não há o que entregar.',
  nadaADesfazer: 'Não há passo nenhum para desfazer.',
  digaOProtocolo: 'Escreva o número do protocolo, ou marque que não deram número.',
  umOuOutro: 'Escreva o número do protocolo ou marque que não deram número: um dos dois.',
  digaQuemEntregou: 'Diga quem entregou.',
  multaNaoSeEntrega: 'A multa paga não tem quem entregou nem protocolo de defesa.',
  diaAFrente: 'O dia não pode ser depois de hoje.',
  horaAFrente: 'A hora não pode ser depois de agora.',
  digaODia: 'Diga em que dia o papel chegou.',
  antesDeChegar: 'O dia não pode ser antes de o papel chegar.',
  antesDaEntrega: 'A decisão não pode ser de antes da entrega.',
  valorSoNaMulta: 'O valor só entra quando a multa ficou.',
  aceitaNaoTemPrazo: 'A defesa aceita encerra o caso: não há prazo novo.',
  multaSoNoAuto: 'Só o auto de infração traz multa.',
  ateAntes: 'A data para arrumar é de hoje em diante.',
  antesDaVisita: 'O dia não pode ser antes da visita.',
  prazoIncompleto: 'Diga quantos dias, a data escrita no papel, ou que ele não diz prazo: uma das três.',
  prazoGrande: 'Este prazo é grande demais. Confira o número.',
  prazoAntes: 'O último dia não pode ser antes de o papel chegar.',
  semPrazoNaVisita: 'O fiscal não deixou papel: não há prazo nem número para anotar.',
  caixaSoDoTrabalho: 'A caixa eletrônica é do Ministério do Trabalho.',
  caixaDepois: 'O aviso entrou na caixa antes de a loja abrir. Confira os dois dias.',
  digaOOrgao: 'Escreva o nome do órgão.',
  semNada: 'Escreva o que ele pediu para arrumar.',
  muitosPontos: 'Este papel já tem coisas demais na lista. Junte algumas.',
  muitasDeUmaVez: 'Ponha até 10 coisas por vez, uma por linha.',
  pontoComprido: 'Cada coisa tem até 200 letras. Escreva mais curto, ou separe em duas linhas.',
  jaFeito: 'Isto já está feito.',
  jaTirado: 'Isto já saiu da lista.',
  naoEstaFeito: 'Isto ainda não estava marcado como feito.',
  pedeFoto: 'A sua empresa pede foto para dar uma tarefa como feita.',
  semFoto: 'Tire uma foto de cada página, ou mande o PDF.',
  fotosNaoJuntam: 'Para juntar as páginas, as fotos precisam ser JPG. Tire de novo pelo celular, ou mande um PDF.',
  arquivoGrande: 'As fotos juntas passam de 10 MB. Mande menos páginas, ou um PDF menor.',
  fotoGrande: 'A foto passa de 5 MB. Tire de novo, um pouco mais longe.',
  naoEFoto: 'Mande uma foto (JPG, PNG ou WebP) ou um PDF.',
  papelDeSaude: 'Isto parece um papel de saúde, e ele não fica no Regem. Nada foi guardado.',
  escolhaOOrgao: 'Diga de que órgão é o papel.',
} as const;

/** Toda porta confere antes de ler o corpo e o banco: desligada, nada é lido nem gravado, e Vencimentos continua como sempre. */
export function exigirLigada(): void {
  if (!fiscalizacaoLigada()) throw conflito(TEXTOS.desligada, 'FISCALIZACAO_INDISPONIVEL');
}
/** A sessão de suporte da DMS entra em outras telas como gerência; aqui, não: o papel é da loja. */
export function exigirDaLoja(u: { categoria: string }): void {
  if (ehSuporte(u)) throw proibido(TEXTOS.soDaLoja, 'SO_DA_LOJA');
}
/** QF-11: o papel, o valor, a defesa e o texto são do presidente e do C&O. A recusa vem antes de olhar se o papel existe. */
export function exigirPresidente(u: { categoria: string }): void {
  exigirDaLoja(u);
  if (!ehPresidente(u)) throw proibido(TEXTOS.soPresidente, 'SO_PRESIDENTE');
}

/** A falha em uma linha, para o log: o código e a mensagem do banco. Os valores da consulta, que o Drizzle põe na mensagem dele, nunca vão. */
export const emUmaLinha = (e: any): string => {
  const erro = e?.cause ?? e;
  return `${erro?.code ? `[${erro.code}] ` : ''}${String(erro?.message ?? erro).split('\n')[0].slice(0, 200)}`;
};

// ── "O que aconteceu" ──────────────────────────────────────────────────────────────────────────────────────

export type TipoDoEvento =
  | 'visita_comecou' | 'visita_mudou' | 'fiscal_anotado' | 'foto' | 'pergunta' | 'saiu' | 'papel_mandado' | 'orientou' | 'engano'
  | 'conferiu' | 'mudou' | 'ponto_novo' | 'ponto_feito' | 'ponto_desfeito' | 'ponto_tirado' | 'entregou' | 'decidiu' | 'desfez';

/** Os que mudam o caso, e sobem a versão dele: por eles se acha o toque repetido. O que a loja arruma anda à parte. */
export const MUDAM_O_CASO: ReadonlySet<TipoDoEvento> = new Set<TipoDoEvento>(['conferiu', 'mudou', 'entregou', 'decidiu', 'desfez']);

/** O detalhe do evento: escolha fechada, número e dia. Nome de cliente e o que o papel escreve nunca entram. */
export type DetalheDoEvento = Readonly<Record<string, string | number | boolean | null | readonly string[]>>;
export interface DeQue { casoId?: string | null; visitaId?: string | null }

/** Escreve em "O que aconteceu" (só acréscimo). O texto livre é só o da pergunta que o fiscal fez. `id`: o da tentativa, quando repetir não pode acrescentar. */
export async function anotar(
  ex: Executor, quem: Autor, de: DeQue, tipo: TipoDoEvento, o: { id?: string; dia?: string | null; texto?: string | null; detalhe?: DetalheDoEvento } = {},
): Promise<void> {
  await ex.execute(sql`
    insert into fiscalizacao_evento (id, tenant_id, caso_id, visita_id, tipo, dia, texto, por_id, por_nome, detalhe)
    values (coalesce(${o.id ?? null}::uuid, gen_random_uuid()), ${quem.tenantId}::uuid, ${de.casoId ?? null}::uuid, ${de.visitaId ?? null}::uuid, ${tipo}, ${o.dia ?? null}::date, ${o.texto ?? null}, ${quem.colaboradorId}::uuid,
            ${nomeDoAutor(quem)}, ${JSON.stringify(o.detalhe ?? {})}::jsonb)`);
}

export interface EventoLido {
  tipo: TipoDoEvento;
  dia: string | null;
  texto: string | null;
  porId: string | null;
  porNome: string | null;
  detalhe: Record<string, any>;
  em: Date;
  /** O que a loja arruma, quando o evento é de um dos pontos. */
  ponto: string | null;
}
/** O que aconteceu com o papel, e na visita de onde ele veio, na ordem em que foi gravado. */
export async function lerEventos(ex: Executor, tenantId: string, de: DeQue): Promise<EventoLido[]> {
  const r = linhas(
    await ex.execute(sql`
      select e.tipo, e.dia::text as dia, e.texto, e.por_id::text as "porId", e.por_nome as "porNome", e.detalhe, e.criado_em as em, x.texto as ponto
        from fiscalizacao_evento e
        left join fiscalizacao_ponto x on x.id = (e.detalhe->>'ponto')::uuid and x.tenant_id = e.tenant_id
       where e.tenant_id = ${tenantId}::uuid and (e.caso_id = ${de.casoId ?? null}::uuid or e.visita_id = ${de.visitaId ?? null}::uuid)
       order by e.ordem`),
  );
  return r.map((l) => ({ ...l, detalhe: l.detalhe ?? {}, em: new Date(l.em) }));
}
