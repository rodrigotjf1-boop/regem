import type { EtapaQueTrava } from '../cardapio/etapas-sem-como-fechar';
import { CLIENTES_INTEGRACAO } from '../integracao-api/escopos';
import { fraseDaDispensa } from '../orzuni/envios-do-alvo';

// "PUBLICAR NAS INTEGRAÇÕES" (pedido do dono de 06/11/2026): um botão só, no Cardápio, no lugar do "Publicar no GoGeM"
// de Configurações › Equipamentos. Cada integração que usa o cardápio vira uma LINHA, com a frase já em palavras do
// lojista — o servidor decide o que a tela mostra (nada de regra repetida no front):
//   - iFood (pelo Orzuni): AUTOMÁTICO — preço e pausa vão sozinhos pela fila (mig 370). A linha conta o que está a
//     caminho e o que deu problema; o botão não manda nada ao iFood.
//   - GoGeM (totem): busca o cardápio sozinho de tempos em tempos; o botão manda na hora (`GogemPublishService`).
//   - Quem lê cardápio ou fichas pela porta de integração (Farol, aplicativo parceiro): avisado SOZINHO quando muda
//     (mig 316); o botão pede para ler de novo, pela MESMA fila que os gatilhos usam.
// O Liame não lê o cardápio (pedidos, clientes, custos e cupons) — não aparece.

export type Tom = 'ok' | 'atencao' | 'problema' | 'neutro';
export type ModoDaLinha = 'automatico' | 'ao_publicar';

/** O que ESTE "Publicar" fez num destino que o botão aciona (o GoGeM e quem recebe aviso pela porta) — INT-R4-13. */
export type PublicacaoNaLinha = 'feita' | 'falhou' | 'sem_confirmacao';

export type LinhaIntegracao = {
  chave: string;
  rotulo: string;
  modo: ModoDaLinha;
  tom: Tom;
  frase: string;
  /** Itens com problema (no máximo 5), já com o motivo. */
  detalhes?: string[];
  /**
   * Só na resposta do "Publicar" e só nas linhas que o botão aciona: o resultado REAL da gravação/chamada daquele destino.
   * A tela e o resumo decidem por ele — o `modo` diz como a integração recebe no dia a dia, não o que este clique fez.
   */
  publicacao?: PublicacaoNaLinha;
};

export type SituacaoIntegracoes = {
  linhas: LinhaIntegracao[];
  /** Há o que o botão faça (GoGeM ou quem recebe aviso). Só iFood: a janela só mostra a situação. */
  podePublicar: boolean;
  /** Servidor da loja sem a nuvem agora: a tela diz isso, em vez de "nenhuma integração" (V37). */
  semConexao: boolean;
};

/** Escopos de quem lê o cardápio e as fichas pela porta (o aviso da mig 316 depende deles — V51). */
export const ESCOPOS_DO_CARDAPIO = ['catalogo.ler', 'fichas.ler'] as const;

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const dataHora = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  const v = new Date(d);
  return Number.isNaN(v.getTime())
    ? null
    : v.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

// ── iFood ───────────────────────────────────────────────────────────────────────────────

/** O que o envio levava ao iFood, pelo TIPO da operação na fila (`orzuni_envio.tipo`) — a mesma divisão do "Último envio ao iFood". */
export type OQueDoEnvio = 'preco' | 'pausa' | 'cadastro' | 'codigo';
/** `motivo`: o que a fila gravou na dispensa (`resposta.motivo`) — só no "não enviado" que pede a loja (INT-R1-88). */
export type ProblemaIfood = { nome: string | null; situacao: string; resultado: string | null; oQue: OQueDoEnvio | null; motivo?: string | null };
export type FilaIfood = { aCaminho: number; comProblema: number; problemas: ProblemaIfood[] };

/**
 * INT-R1-66 (auditoria de Integrações, rodada 2, 04/12/2026): o tipo da fila decide o rótulo. Antes tudo que não era preço virava
 * "pausa" — o cadastro (`cadastro_item`) e a troca de código (`codigo_item`) recusados apareciam como "pausa". Tipo desconhecido
 * não vira "pausa": fica fora (null) e a linha diz só o motivo.
 */
export function oQueDoEnvio(tipo: unknown): OQueDoEnvio | null {
  const t = String(tipo ?? '');
  if (t === 'preco_item' || t === 'preco_opcao') return 'preco';
  if (t === 'status_item' || t === 'status_opcao') return 'pausa';
  if (t === 'cadastro_item') return 'cadastro';
  if (t === 'codigo_item') return 'codigo';
  return null;
}
const ROTULO_DO_ENVIO: Record<OQueDoEnvio, string> = { preco: 'preço', pausa: 'pausa', cadastro: 'cadastro', codigo: 'código' };

/** O motivo de um envio com problema, como a tela do produto diz ("Último envio ao iFood"). */
export function motivoDoProblema(p: Pick<ProblemaIfood, 'situacao' | 'resultado'> & { motivo?: string | null }): string {
  if (p.situacao === 'desistiu') return 'não enviado (o iFood não respondeu por 24 h)';
  // INT-R1-88 (auditoria de Integrações R1, 09/12/2026): o envio que o Regem nem mandou porque a LOJA precisa corrigir o
  // produto (o nome acima do limite do iFood…) — o motivo gravado na fila, com a frase do "Último envio ao iFood".
  if (p.resultado === 'dispensado') return `não enviado: ${fraseDaDispensa(p.motivo) ?? 'corrija o produto e salve de novo'}`;
  if (p.resultado === 'nao_encontrado') return 'o código PDV não existe no iFood desta loja';
  if (p.resultado === 'recusado') return 'recusado pelo iFood';
  if (p.resultado === 'parcial') return 'aplicado em parte';
  return 'com problema';
}

export function linhaDoIfood(f: FilaIfood): LinhaIntegracao {
  const base = 'Vai sozinho: preço e pausa chegam ao iFood em segundos, sem precisar publicar.';
  const partes: string[] = [];
  if (f.aCaminho > 0) partes.push(`${plural(f.aCaminho, 'envio a caminho', 'envios a caminho')}.`);
  if (f.comProblema > 0)
    partes.push(`${plural(f.comProblema, 'item com problema', 'itens com problema')} — veja "Último envio ao iFood" no produto.`);
  const tom: Tom = f.comProblema > 0 ? 'problema' : f.aCaminho > 0 ? 'atencao' : 'ok';
  const linha: LinhaIntegracao = {
    chave: 'ifood',
    rotulo: 'iFood',
    modo: 'automatico',
    tom,
    frase: partes.length ? `${base} ${partes.join(' ')}` : `${base} Tudo em dia.`,
  };
  if (f.problemas.length)
    linha.detalhes = f.problemas
      .slice(0, 5)
      .map((p) => `${p.nome ?? 'Item apagado'}${p.oQue ? ` (${ROTULO_DO_ENVIO[p.oQue]})` : ''}: ${motivoDoProblema(p)}`);
  return linha;
}

// ── GoGeM ───────────────────────────────────────────────────────────────────────────────

export function linhaDoGogem(): LinhaIntegracao {
  return {
    chave: 'gogem',
    rotulo: 'GoGeM (totem)',
    modo: 'ao_publicar',
    tom: 'neutro',
    frase: 'Busca o cardápio sozinho a cada poucos minutos. Publicar manda as mudanças na hora.',
  };
}

/**
 * O resultado do "Publicar" no GoGeM, para a linha. Só é "publicado" com a contagem que o GoGeM devolve (inteiro, zero ou
 * mais); a resposta sem ela (204, corpo que não é JSON, contagem negativa ou quebrada) não confirma nada — a linha diz
 * isso e para onde olhar, nunca "atualiza o totem agora" (INT-R1-20).
 */
export function linhaDoGogemPublicado(r: { ok: true; alterados?: number; semConfirmacao?: boolean } | { erro: string }): LinhaIntegracao {
  if ('erro' in r) return { ...linhaDoGogem(), tom: 'problema', frase: r.erro, publicacao: 'falhou' };
  const n = r.alterados;
  if (r.semConfirmacao || n == null || !Number.isInteger(n) || n < 0)
    return {
      ...linhaDoGogem(),
      tom: 'atencao',
      frase: 'O GoGeM recebeu o pedido, mas não confirmou a atualização. O totem busca o cardápio sozinho a cada poucos minutos: confira nele daqui a pouco.',
      publicacao: 'sem_confirmacao',
    };
  const frase = n === 0 ? 'Publicado: o totem já estava em dia.' : `Publicado: ${plural(n, 'produto atualizado', 'produtos atualizados')} no totem.`;
  return { ...linhaDoGogem(), tom: 'ok', frase, publicacao: 'feita' };
}

// ── Quem lê pela porta (Farol, parceiro) ────────────────────────────────────────────────

export type LeitorDaPorta = {
  cliente: string;
  /** Tem endereço de aviso registrado e não pausado. */
  comAviso: boolean;
  /** Algum registro pausado (falhou por dias, ou o destino disse que a conexão acabou). */
  pausado: boolean;
  ultimoAviso: Date | string | null;
};

export const rotuloDoCliente = (cliente: string): string => CLIENTES_INTEGRACAO[cliente]?.rotulo ?? 'Aplicativo parceiro';

/**
 * A linha de quem lê pela porta. `pedido` = o resultado do pedido de ler de novo DESTE "Publicar" (só para quem tem
 * aviso): `true` = gravado na fila; `'falhou'` = a gravação não entrou (INT-R4-13 — antes a linha ficava verde e o resumo
 * dizia "Publicado nas integrações." com zero marcas na fila); `false` = não houve "Publicar" (só a situação).
 */
export function linhaDoLeitor(l: LeitorDaPorta, pedido: boolean | 'falhou' = false): LinhaIntegracao {
  const chave = `porta:${l.cliente}`;
  const rotulo = rotuloDoCliente(l.cliente);
  if (l.pausado && !l.comAviso)
    return {
      chave,
      rotulo,
      modo: 'automatico',
      tom: 'problema',
      frase: 'O aviso está pausado (o endereço deles parou de responder). Peça para refazerem a conexão no Regem.',
    };
  if (!l.comAviso)
    return { chave, rotulo, modo: 'automatico', tom: 'neutro', frase: 'Lê o cardápio direto do Regem quando precisa: não há o que enviar.' };
  if (pedido === 'falhou')
    return {
      chave,
      rotulo,
      modo: 'automatico',
      tom: 'problema',
      frase: 'Não deu para pedir a leitura de novo agora. Tente publicar de novo em instantes.',
      publicacao: 'falhou',
    };
  if (pedido)
    return {
      chave,
      rotulo,
      modo: 'automatico',
      tom: 'ok',
      frase: 'Pedido para ler de novo enviado: o aviso sai em até 1 minuto.',
      publicacao: 'feita',
    };
  const ultimo = dataHora(l.ultimoAviso);
  return {
    chave,
    rotulo,
    modo: 'automatico',
    tom: 'ok',
    frase: `Avisado sozinho quando o cardápio ou as fichas mudam (em até 1 minuto).${ultimo ? ` Último aviso: ${ultimo}.` : ''}`,
  };
}

/** A fonte que não deu para ler agora (a tela separa "não tem" de "não li" — V37). */
export const linhaNaoLida = (chave: string, rotulo: string): LinhaIntegracao => ({
  chave,
  rotulo,
  modo: 'automatico',
  tom: 'problema',
  frase: 'Não deu para ler a situação agora. Tente de novo em instantes.',
});

/** A ordem das linhas: iFood, GoGeM, depois quem lê pela porta (por nome). */
export function ordenarLinhas(linhas: LinhaIntegracao[]): LinhaIntegracao[] {
  const peso = (l: LinhaIntegracao) => (l.chave === 'ifood' ? 0 : l.chave.startsWith('gogem') ? 1 : 2);
  return [...linhas].sort((a, b) => peso(a) - peso(b) || a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
}

/** O botão faz algo: GoGeM ligado, ou alguém recebe aviso pela porta. */
export const podePublicar = (linhas: LinhaIntegracao[], leitores: LeitorDaPorta[]): boolean =>
  linhas.some((l) => l.chave === 'gogem') || leitores.some((l) => l.comAviso);

/**
 * O "Publicar" falhou em algum destino (a tela mostra o aviso de erro). Pelo resultado de cada destino (`publicacao`);
 * a linha sem ele (resposta de antes) cai na regra antiga — o problema numa linha "ao publicar".
 */
export const publicarFalhouEm = (l: LinhaIntegracao): boolean =>
  l.publicacao ? l.publicacao === 'falhou' : l.tom === 'problema' && l.modo === 'ao_publicar';
const semConfirmacaoEm = (l: LinhaIntegracao): boolean =>
  l.publicacao ? l.publicacao === 'sem_confirmacao' : l.tom === 'atencao' && l.modo === 'ao_publicar';

/**
 * O resumo do "Publicar" para o aviso da tela (uma frase), pelo resultado REAL de cada destino que o botão aciona.
 * INT-R4-13: nenhum destino recebeu (o Farol sozinho com a gravação do pedido recusada; o GoGeM sozinho fora) = "nada foi
 * publicado", nunca "Publicado nas integrações."; com outro destino que recebeu, o parcial ("Publicado, menos em: …").
 * INT-R1-43 (rodada 1 refeita, 03/12/2026): o parcial e o "Publicado" só com UM destino que confirmou (`feita`). O GoGeM que
 * respondeu sem confirmar e o Farol que não recebeu o pedido davam "Publicado, menos em: Farol." com zero confirmações; agora
 * "Nada foi confirmado", com as falhas e o que ainda não confirmou. Sem nenhum destino acionado, nada foi publicado.
 */
export function resumoDoPublicar(linhas: LinhaIntegracao[]): string {
  const falhas = linhas.filter(publicarFalhouEm);
  // O que respondeu sem confirmar (INT-R1-20) não entra no "publicado".
  const semConfirmar = linhas.filter(semConfirmacaoEm);
  const fora = semConfirmar.length ? ` Sem confirmação de: ${semConfirmar.map((l) => l.rotulo).join(', ')}.` : '';
  const recebeu = linhas.some((l) => l.publicacao === 'feita' || (!l.publicacao && l.tom === 'ok' && l.modo === 'ao_publicar'));
  const naoRecebeu = () =>
    `${falhas.map((l) => l.rotulo).join(', ')} não ${falhas.length === 1 ? 'recebeu' : 'receberam'} o pedido.`;
  if (!recebeu) {
    if (falhas.length && semConfirmar.length) return `Nada foi confirmado: ${naoRecebeu()}${fora} Tente de novo em instantes.`;
    if (falhas.length) return `Nada foi publicado: ${naoRecebeu()} Tente de novo em instantes.`;
    if (semConfirmar.length) return `Pedido enviado.${fora}`;
    return 'Nada foi publicado: nenhuma integração recebe o cardápio pelo botão agora.';
  }
  if (falhas.length) return `Publicado, menos em: ${falhas.map((l) => l.rotulo).join(', ')}.${fora}`;
  return semConfirmar.length ? `Pedido enviado.${fora}` : 'Publicado nas integrações.';
}

// ── O totem e a TV na Gestão do catálogo (protótipo `mockups/regem-catalogo-totem-tv.html`, aprovado em 10/12/2026) ────

/**
 * As colunas "Totem (GoGeM)" e "TV (RegeMBoard)" aparecem só com a ligação viva nesta loja (TT-1), pela mesma conferência
 * do "Publicar": o totem pelo registro dos avisos do GoGeM; a TV pelo token do RegeMBoard com a permissão da
 * disponibilidade. `null` = não deu para ler agora (a tela diz isso; nunca vira "não ligado" — V37).
 */
export type CanaisDaLoja = {
  totem: boolean | null;
  tv: boolean | null;
  semConexao: boolean;
  /**
   * Só com o totem ligado: os produtos que ele mostra como "Esgotado" porque uma etapa não tem como ser completada
   * (`produtosQueNaoFecham`), pelo id do produto. Ausente = o totem não está ligado, ou não deu para ler agora.
   */
  naoFecham?: Record<string, EtapaQueTrava>;
};

/** O que a pausa (ou a edição) do totem fez ao ser publicada na hora (TT-3). `publicado: false` = a tela oferece "Tentar de novo". */
export type PublicacaoNoTotem = { publicado: boolean; frase: string; semConexao: boolean };

export const FRASE_TOTEM_GUARDADO = 'Guardado no Regem. O GoGeM não respondeu; o totem pega na próxima leitura, em até 5 min.';

/** O que pode acontecer ao publicar no totem — o resultado do `GogemPublishService` ou o motivo de nem ter chamado. */
export type EnvioAoTotem =
  | { ok: true; alterados?: number; semConfirmacao?: boolean }
  | { erro: string }
  | 'sem_totem'
  | 'sem_nuvem'
  | 'nao_subiu';

/** A frase da célula do totem, pelo resultado do envio ao GoGeM (o mesmo `GogemPublishService` do "Publicar"). */
export function publicacaoNoTotem(r: EnvioAoTotem): PublicacaoNoTotem {
  if (r === 'sem_totem')
    return { publicado: false, frase: 'O totem não está ligado nesta loja: a mudança vale no Regem.', semConexao: false };
  if (r === 'sem_nuvem')
    return { publicado: false, frase: 'Guardado no Regem. Sem conexão com a nuvem agora; o totem pega quando a internet voltar.', semConexao: true };
  if (r === 'nao_subiu')
    return {
      publicado: false,
      frase: 'Guardado no Regem. A mudança ainda está subindo para a nuvem; o totem pega na próxima leitura, em até 5 min.',
      semConexao: false,
    };
  if ('erro' in r) return { publicado: false, frase: FRASE_TOTEM_GUARDADO, semConexao: false };
  if (r.semConfirmacao || r.alterados == null || !Number.isInteger(r.alterados) || r.alterados < 0)
    return { publicado: false, frase: 'O GoGeM recebeu, mas não confirmou; o totem pega na próxima leitura, em até 5 min.', semConexao: false };
  return { publicado: true, frase: 'Publicado no totem.', semConexao: false };
}
