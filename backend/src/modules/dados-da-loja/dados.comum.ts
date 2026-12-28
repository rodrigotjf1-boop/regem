import { SQL, sql } from 'drizzle-orm';
import { UUID, ehPresidente, linhas, lojasVisiveis, proibido, type Executor, type Loja } from '../contas-a-pagar/contas.comum';

// As peças que os serviços do pedido de dados dividem: quem está pedindo, que pedidos ele alcança, as recusas com o motivo em `code` e "O que
// aconteceu". Nada de regra de negócio aqui (`dados.regras.ts`), nem de frase (`dados.frases.ts`).

export {
  conflito, ehPresidente, linhas, lojaDaEscrita, lojasVisiveis, naoAchei, proibido, recusar, repetiuChave, semTabela, UUID, type Executor, type Loja,
} from '../contas-a-pagar/contas.comum';

export const TEXTOS = {
  soPresidente: 'Só o presidente e o C&O fazem isto.',
  soDaLoja: 'Os pedidos de dados são da loja. O suporte da DMS não vê nem mexe.',
  naoAchei: 'Pedido não encontrado.',
  mudou: 'Este pedido mudou enquanto você olhava. Veja como ele está agora e tente de novo.',
  jaFeito: 'Este pedido já está feito.',
  naoCabe: 'Isto não cabe neste pedido, do jeito que ele está agora.',
  faltaConferir: 'Falta conferir quem é. Sem isso, nada sai e nada se entrega.',
  jaConferido: 'Já conferiram quem é.',
  jaSeparada: 'A gravação já foi separada.',
  jaLembrei: 'A gerência já foi lembrada há pouco. Espere uma hora para lembrar de novo.',
  semCadastro: 'Não achei esse cadastro nesta empresa. Confira o número.',
  semCodigo: 'Não há código esperando resposta. Mande outro.',
  codigoVenceu: 'O código venceu. Mande outro.',
  codigoFechou: 'Três códigos errados. Mande outro, ou veja o documento na loja.',
  codigoHaPouco: 'Um código saiu há menos de um minuto. Espere chegar.',
  muitosCodigos: 'Já saíram 5 códigos para este pedido hoje. Veja o documento na loja, ou tente amanhã.',
  soEmGravacao: 'O dia, a hora e a câmera só entram no pedido de uma gravação.',
  faltaOEmail: 'Escreva o e-mail da loja por onde as pessoas pedem.',
  ajustesMudaram: 'Os ajustes mudaram enquanto você olhava. Veja como estão agora e salve de novo.',
  contagemMudou: 'O que a loja tem desta pessoa mudou enquanto você olhava. Veja a lista de agora e tente de novo.',
  jaAberto: 'Esta pessoa já tem um pedido igual aberto.',
  chaveUsada: 'Este pedido já tinha sido guardado, com outros dados. Veja como ele ficou.',
  bloqueadoPeloPin: 'O PIN foi errado 5 vezes aqui. Tente de novo amanhã.',
  travadoNoDia: 'O PIN de aprovação foi errado vezes demais hoje. Tente de novo amanhã.',
  semPin: 'Crie antes o seu PIN de aprovação.',
  semChave: 'Não deu para guardar o arquivo com segurança agora. Nada mudou. Fale com o suporte da DMS.',
  linkNaoAbre: 'Este link não abre mais. Peça outro à loja.',
  codigoDaCopia: 'O código tem 8 letras e números.',
  copiaFechou: 'Cinco códigos errados. O link fechou, e a cópia saiu daqui. Peça outra à loja.',
  copiaSaiu: 'Esta cópia já saiu do Regem. Para fazer outra, anote um pedido novo.',
  diaDaEntrega: 'O dia da entrega vai do dia da gravação até hoje.',
  fotoDoPedido: 'Mande uma foto (JPG, PNG ou WebP) ou um PDF.',
  semFotoDoPedido: 'Este pedido não tem a foto do papel.',
  camerasDoPresidente: 'Nesta empresa, quem cuida das câmeras é o presidente.',
  camerasMudaram: 'As câmeras desta loja mudaram enquanto você olhava. Veja como estão agora e tente de novo.',
  folhaMudou: 'A folha mudou enquanto você lia. Leia como está agora e confira de novo.',
  lojaSemCamera: 'Loja sem câmera não tem lugar, placa nem quem vê. Tire da lista, ou diga que ela tem câmera.',
  nomeDoLugar: 'Escreva como a loja chama esse lugar.',
  semEndereco: 'O Regem não guarda endereço de câmera nem senha de gravador. Tire isso do texto.',
  quemVeDoCadastro: 'Quem trabalha na loja se escolhe na lista. Quem instalou e a empresa que vigia, pelo nome.',
  saiuDaLista: 'Isto saiu da lista desta loja. Veja como ela está agora.',
  pessoaForaDaLista: 'Esta pessoa não trabalha mais aqui, ou não é desta loja. Escolha outra.',
  avisoForaDaLista: 'Este documento não vale mais nesta loja. Escolha outro.',
  combinadoMudou: 'Os dias combinados mudaram enquanto você olhava. Veja quantos são agora.',
  respondaAntes: 'Diga antes se esta loja tem câmera.',
  faltaAcertar: 'Ainda há o que acertar nesta loja.',
  acertoNaoCabe: 'Isto não cabe nesta loja, do jeito que ela está agora.',
  diaDoAcerto: 'O dia vai até hoje.',
  fotoDaCamera: 'Mande uma foto (JPG, PNG ou WebP).',
  semFoto: 'Esta foto não está mais aqui.',
  semCaso: 'Caso não encontrado.',
  casoMudou: 'Este caso mudou enquanto você olhava. Veja como ele está agora e tente de novo.',
  casoJaAberto: 'Este caso já tinha sido aberto, com outros dados. Veja como ele ficou.',
  casoNaoCabe: 'Isto não cabe neste caso, do jeito que ele está agora.',
  soEmAparelho: 'O aparelho, quem usava e o WhatsApp só entram quando um aparelho sumiu.',
  qualAparelho: 'Diga qual aparelho sumiu e se foi furtado ou perdido.',
  soSemAparelho: 'Que dado era e quantas pessoas, aqui, quem conta é o Regem.',
  conteOQueHouve: 'Conte o que houve, em uma frase.',
  horaQueSoube: 'A hora em que a loja soube vai até agora.',
  soubeHaMuito: 'O registro fica 5 anos. Este caso é mais antigo que isso.',
  foiAntes: 'O que houve veio antes de a loja saber. Confira o dia e a hora.',
  soubeDepoisDoAviso: 'Já há uma decisão ou um aviso marcado antes deste dia. Confira quando a loja soube.',
  foiDiaEHora: 'Diga o dia e a hora em que aconteceu, ou deixe os dois em branco.',
  foiLonge: 'Confira o dia em que aconteceu.',
  quemUsavaNaoAchei: 'Esta pessoa não está mais no cadastro, ou não é desta loja. Escolha outra.',
  aparelhoNaoAchei: 'Este aparelho não está mais na lista desta loja. Escolha outro.',
  passoComOPresidente: 'Este passo é de quem usava o aparelho ou do presidente.',
  passoDosAparelhos: 'O seu perfil não abre os aparelhos da loja. Peça ao presidente.',
  passoJaFeito: 'Este passo já está feito.',
  passoNaoFeito: 'Este passo ainda não está marcado.',
  horaDoPasso: 'A hora vai de quando aconteceu até agora.',
  soNoBoletim: 'O número e a foto são só do boletim.',
  pinIgual: 'O PIN ainda é o mesmo. Troque em Cadastros › Colaboradores, na ficha da pessoa, e toque de novo.',
  escrevaONome: 'Escreva o nome do computador, como ele aparece aqui, para desligar.',
  naoDesligou: 'Não consegui agora. Nada mudou. Tente de novo, ou use a tela de sempre.',
  dizOMotivo: 'Escreva por que a loja decidiu não avisar.',
  avisouQuem: 'Marque quem a loja avisou: as pessoas, a ANPD ou as duas.',
  jaAvisado: 'Isto já estava marcado.',
  diaDoAviso: 'O dia vai de quando a loja soube até hoje.',
  numeroSoDaAnpd: 'O número é o que a ANPD deu. Marque que ela foi avisada.',
  receberamSoDasPessoas: 'Quantas receberam e por onde entram com o aviso às pessoas.',
  diaDepoisDoAviso: 'O dia vem depois do aviso, e vai até hoje.',

  semEmailDoAdvogado: 'O advogado está sem e-mail. Escreva o contato dele em Ajustes.',
  semWhatsappDoAdvogado: 'O advogado está sem WhatsApp. Escreva o contato dele em Ajustes.',
  semAdvogado: 'Escreva antes o contato do advogado, em Ajustes.',
  escrevaOTexto: 'Escreva o que vai para o advogado.',
  whatsappInvalido: 'Este WhatsApp não parece certo. Escreva com o DDD.',
  emailInvalido: 'Este e-mail não parece certo. Confira.',
  envioEmCurso: 'O envio já está saindo. Espere um pouco.',
  emailDesligado: 'O e-mail do Regem não está funcionando agora. Nada saiu.',
  contatoDoAdvogado: 'Escreva o WhatsApp ou o e-mail do advogado.',
  advogadoMudou: 'O contato mudou enquanto você olhava. Veja como está agora e salve de novo.',
  provaDoAviso: 'Mande uma foto (JPG, PNG ou WebP) ou um PDF.',
  semAnexo: 'Este arquivo não está mais aqui.',
} as const;

/** Quem fez: alguém da equipe (a pessoa logada serve como está), ou ninguém — a própria pessoa, pela conversa com o atendente. */
export interface Autor {
  tenantId: string;
  colaboradorId: string | null;
  categoria: string | null;
  nome?: string | null;
  /** Pela conversa com o Mister: a auditoria mostra por onde foi. */
  origem?: 'mister';
}
/** O nome de quem fez: o do acesso; sem ele, o do cadastro. */
export const nomeDoAutor = (q: Autor): SQL =>
  sql`coalesce(${q.nome ?? null}::text, (select nome from colaborador where id = ${q.colaboradorId}::uuid and tenant_id = ${q.tenantId}::uuid))`;

/** A sessão de suporte da DMS entra em outras telas como gerência; aqui, não: os dados são das pessoas, e quem responde por eles é a loja. */
export const ehSuporte = (u: { categoria: string }): boolean => u.categoria === 'suporte';
export function exigirDaLoja(u: { categoria: string }): void {
  if (ehSuporte(u)) throw proibido(TEXTOS.soDaLoja, 'SO_DA_LOJA');
}
export function exigirPresidente(u: { categoria: string }): void {
  if (!ehPresidente(u)) throw proibido(TEXTOS.soPresidente, 'SO_PRESIDENTE');
}

/** O papel que a pessoa tem nesta tela: quem não é presidente (nem C&O) é tratado como a gerência, com a vista e a parte dela. */
export const papelDe = (u: { categoria: string }): 'presidente' | 'gerente' => (ehPresidente(u) ? 'presidente' : 'gerente');

export interface Recorte {
  lojas: Loja[];
  /** A condição sobre `dados_pedido p`: os pedidos que esta pessoa alcança. */
  onde: SQL;
}

/**
 * Os pedidos que a pessoa alcança. O presidente em "todas as lojas" vê todos; com uma loja escolhida, os dela e os que não têm loja (V4). O
 * gerente, só os da loja dele; os sem loja, só quando a empresa tem uma loja só. Quem não tem loja nenhuma não alcança nada.
 */
export async function recorteDe(ex: Executor, u: { tenantId: string; categoria: string }, unidade: string | null): Promise<Recorte> {
  exigirDaLoja(u);
  const lojas = await lojasVisiveis(ex, u, unidade);
  // O cabeçalho da loja vem do navegador: sem a forma de um id, não alcança nada.
  if (unidade !== null && !UUID.test(unidade)) return { lojas: [], onde: sql`false` };
  if (ehPresidente(u)) return { lojas, onde: unidade ? sql`(p.unidade_id = ${unidade}::uuid or p.unidade_id is null)` : sql`true` };
  if (lojas.length !== 1) return { lojas: [], onde: sql`false` };
  // `unidade` nula, para quem não é presidente, é a loja única da empresa.
  return { lojas, onde: unidade === null ? sql`true` : sql`p.unidade_id = ${lojas[0].id}::uuid` };
}

export type TipoDoEvento =
  | 'pediu' | 'achou_cadastro' | 'codigo_mandado' | 'codigo_nao_saiu' | 'codigo_errado' | 'codigo_fechou' | 'conferiu' | 'nao_conferiu' | 'lembrou' | 'separou'
  | 'cashback_avisado' | 'copia_pronta' | 'copia_aberta' | 'copia_venceu' | 'fechou' | 'respondeu';

/** O que se anota sem mudar o pedido: a versão continua a mesma, e a última mudança é a que veio antes. */
export const NAO_MUDA_O_PEDIDO: ReadonlySet<TipoDoEvento> = new Set<TipoDoEvento>([
  'codigo_mandado', 'codigo_nao_saiu', 'codigo_errado', 'codigo_fechou', 'copia_aberta', 'copia_venceu', 'respondeu',
]);

/** O detalhe do evento: só escolha fechada, número e dia. O nome e a fala da pessoa nunca entram. */
export type DetalheDoEvento = Readonly<Record<string, string | number | boolean | null>>;

/** Escreve em "O que aconteceu" (só acréscimo). */
export async function anotarNoPedido(ex: Executor, pedidoId: string, quem: Autor, tipo: TipoDoEvento, detalhe: DetalheDoEvento = {}): Promise<void> {
  await ex.execute(sql`
    insert into dados_pedido_evento (tenant_id, pedido_id, tipo, por_id, por_nome, detalhe)
    values (${quem.tenantId}::uuid, ${pedidoId}::uuid, ${tipo}, ${quem.colaboradorId}::uuid, ${nomeDoAutor(quem)}, ${JSON.stringify(detalhe)}::jsonb)`);
}

export interface EventoLido {
  tipo: TipoDoEvento;
  porId: string | null;
  porNome: string | null;
  detalhe: Record<string, any>;
  em: Date;
}

/** "O que aconteceu", na ordem em que foi gravado. */
export async function lerEventos(ex: Executor, tenantId: string, pedidoId: string): Promise<EventoLido[]> {
  const r = linhas(
    await ex.execute(sql`
      select tipo, por_id::text as por_id, por_nome, detalhe, criado_em from dados_pedido_evento
       where tenant_id = ${tenantId}::uuid and pedido_id = ${pedidoId}::uuid order by ordem`),
  );
  return r.map((l) => ({ tipo: l.tipo, porId: l.por_id, porNome: l.por_nome, detalhe: l.detalhe ?? {}, em: new Date(l.criado_em) }));
}
