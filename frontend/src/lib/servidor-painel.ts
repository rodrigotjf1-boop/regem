// REGRAS PURAS DOS CARTÕES DO PAINEL DO SERVIDOR (Configurações › Servidor local) — auditoria do Edge, rodada 1 do prompt
// único (04/12/2026), frente F. Sem React nem API, para o `check:servidor-local` provar cada uma:
//   EDGE-R1-61 — "Restaurar agora" só liberado com o estado LIDO e nada pedido nem rodando (a falha da leitura é "não li");
//   EDGE-R1-62 — só a leitura mais nova pinta o cartão (V64, `soAMaisNova`), inclusive depois de um comando e nos erros;
//   EDGE-R1-67 — o resultado do envio do diagnóstico diz o que saiu (tamanho, arquivos cortados e os que ficaram de fora);
//   EDGE-R1-68 — o cartão do autenticador separa "não li" de "sem servidor" (V37).
import { soAMaisNova } from './leitura-mais-nova';

/** O que uma leitura do cartão fez: pintou o cartão, falhou (a mais nova), ou foi descartada (outra mais nova veio depois). */
export type ResultadoDaLeitura<T> = { tipo: 'lida'; valor: T } | { tipo: 'falhou'; erro: unknown } | { tipo: 'descartada' };

/** Sem resposta neste prazo, a leitura conta como falha (o laço de acompanhamento nunca fica preso numa chamada pendurada). */
export const PRAZO_DA_LEITURA_MS = 15_000;

function comPrazo<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((ok, falha) => {
    const t = setTimeout(() => falha(new Error(`sem resposta em ${Math.round(ms / 1000)} s`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        ok(v);
      },
      (e) => {
        clearTimeout(t);
        falha(e);
      },
    );
  });
}

/**
 * A leitura do estado de um cartão (EDGE-R1-62). Antes, duas consultas simultâneas pintavam o cartão na ordem em que
 * VOLTAVAM: a mais nova (concluído) chegava antes e a mais antiga (em andamento) depois — a tela voltava de concluído para em
 * andamento. Agora só a mais nova aplica (o resultado, o erro e o "terminou"); `invalidar()` descarta as que estão no caminho
 * (quem dá um comando chama depois dele). `{ seLivre: true }` (o relógio do acompanhamento) não começa outra com uma em voo —
 * sem isso, com o servidor respondendo devagar, cada leitura seria descartada pela seguinte e nenhuma pintaria o cartão.
 */
export function leituraDoCartao<T>(
  buscar: () => Promise<T>,
  aplicar: (valor: T) => void,
  falhar: (erro: unknown) => void,
  prazoMs = PRAZO_DA_LEITURA_MS,
) {
  const ler = soAMaisNova();
  let emVoo = 0;
  const leitura = async (o?: { seLivre?: boolean }): Promise<ResultadoDaLeitura<T>> => {
    if (o?.seLivre && emVoo > 0) return { tipo: 'descartada' };
    emVoo++;
    let r: ResultadoDaLeitura<T> = { tipo: 'descartada' };
    try {
      await ler(
        () => comPrazo(buscar(), prazoMs),
        (valor) => {
          r = { tipo: 'lida', valor };
          aplicar(valor);
        },
        (erro) => {
          r = { tipo: 'falhou', erro };
          falhar(erro);
        },
      );
    } finally {
      emVoo--;
    }
    return r;
  };
  return Object.assign(leitura, {
    /** Nenhuma leitura em andamento pinta mais nada (nem o erro). */
    invalidar() {
      ler.invalidar();
    },
  });
}

/** O botão "Restaurar agora" e o rótulo dele. */
export type SituacaoDaRestauracao = { liberada: boolean; rotulo: string };

/**
 * EDGE-R1-61: com o banco recusando as leituras, a API respondia "parada" e a tela liberava "Restaurar agora" na
 * indisponibilidade. Agora: a leitura falhou (`naoLido`) ou ainda não veio → travado; liberado SÓ com o estado lido e nada pedido
 * nem rodando — pela decisão do servidor (`livre`, V80) ou, no servidor antigo, pelos dois campos lidos de fato.
 */
export function situacaoDaRestauracao(st: any, naoLido: boolean, enviando = false): SituacaoDaRestauracao {
  if (naoLido) return { liberada: false, rotulo: 'Restaurar agora' };
  if (!st || typeof st !== 'object') return { liberada: false, rotulo: 'Conferindo…' };
  if (st.restaurando === true) return { liberada: false, rotulo: 'Restaurando…' };
  if (st.solicitado === true) return { liberada: false, rotulo: 'Na fila…' };
  if (enviando) return { liberada: false, rotulo: 'Iniciando…' };
  const livre = 'livre' in st ? st.livre === true : st.restaurando === false && st.solicitado === false;
  return { liberada: livre, rotulo: 'Restaurar agora' };
}

/** EDGE-R1-68: o que o cartão do autenticador mostra. */
export type EstadoDoAutenticador = 'carregando' | 'nao_li' | 'sem_servidor' | 'pronto';

/** A consulta falhou = "não li" (com "Tentar de novo"), nunca "instale o servidor" (V37: a tela separa vazio de não li). */
export function estadoDoAutenticador(carregando: boolean, erro: string, srv: any): EstadoDoAutenticador {
  if (carregando) return 'carregando';
  if (erro) return 'nao_li';
  return srv?.instalado ? 'pronto' : 'sem_servidor';
}

const milhar = (n: number) => n.toLocaleString('pt-BR');

/**
 * EDGE-R1-67: a mensagem do "Enviar logs pro suporte". Diz o tamanho que SAIU, quantos arquivos, quais foram só com o fim (o mais
 * recente) e quais ficaram de fora. Servidor antigo (sem a lista de arquivos): a mensagem de antes.
 */
export function textoDoEnvioDeLogs(r: any): string {
  if (!r?.ok) return `Não consegui enviar o log agora${r?.erro ? ` (${r.erro})` : ''}. Tente de novo em instantes.`;
  if (!Array.isArray(r.arquivos)) return 'Log recente enviado para o suporte. ✅';
  const n = r.arquivos.length;
  const tamanho = Number.isFinite(Number(r.tamanho)) ? `${milhar(Number(r.tamanho))} caracteres` : 'o log';
  const cortados: string[] = Array.isArray(r.cortados) ? r.cortados : [];
  const omitidos: string[] = Array.isArray(r.omitidos) ? r.omitidos : [];
  return (
    `Log recente enviado para o suporte ✅ — ${tamanho} de ${n} arquivo${n === 1 ? '' : 's'}.` +
    (cortados.length ? ` Só o trecho mais recente de: ${cortados.join(', ')}.` : '') +
    (omitidos.length ? ` Ficaram de fora: ${omitidos.join(', ')}.` : '')
  );
}
