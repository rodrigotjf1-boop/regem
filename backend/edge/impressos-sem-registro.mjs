// O CUPOM QUE SAIU E NÃO FOI REGISTRADO (IMP-R1-03, auditoria de Impressão, 28/11/2026). O papel saiu e as três tentativas de
// gravar "impresso" falharam (banco reiniciando, conexão caída): a reserva vencia e o MESMO cupom saía de novo. Agora o id fica
// num arquivo até a gravação entrar — o worker grava antes de pegar trabalho novo e, se a fila lhe entregar esse id de novo,
// marca sem imprimir. O arquivo sobrevive ao reinício do serviço (a estação e o agente já guardavam isto — `lembrarImpresso`).
//
// Rodada 2 (29/11/2026): quando o PRÓPRIO arquivo não grava (disco cheio, pasta sem permissão), `guardar()` devolvia false e o
// daemon seguia dizendo "guardado" — depois do reinício o id não existia e o cupom saía duas vezes. Agora: (1) há um segundo
// lugar (`reserva`, fora da pasta do serviço) — vale o primeiro que gravar, e a leitura junta os dois; (2) `guardar()` diz se
// ficou em disco e, se não ficou, `persistir()` tenta de novo a cada ciclo enquanto o serviço está de pé (a memória em uso já
// impede a reimpressão até lá); (3) o daemon escreve no log os dois casos de forma diferente.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Um conjunto de ids guardado em `arquivo` (JSON) e, se informado, também em `reserva`. Nunca lança: arquivo ausente ou
 * estragado começa vazio.
 */
export function registroLocal(arquivo, { reserva } = {}) {
  const caminhos = [arquivo, reserva].filter(Boolean);
  let ids = new Set();
  for (const c of caminhos) {
    try {
      const v = JSON.parse(readFileSync(c, 'utf8'));
      if (Array.isArray(v)) for (const id of v) ids.add(String(id));
    } catch {
      /* sem arquivo (o normal) ou estragado: segue com o que tem */
    }
  }
  let emDisco = true; // o conjunto em uso está gravado em ALGUM dos caminhos?
  const gravarEm = (c) => {
    try {
      mkdirSync(dirname(c), { recursive: true });
      const tmp = `${c}.tmp`;
      writeFileSync(tmp, JSON.stringify([...ids]));
      renameSync(tmp, c); // troca inteira: nunca fica um arquivo pela metade
      return true;
    } catch (e) {
      console.error(`  ! não gravei ${c}: ${e?.message ?? e}`);
      return false;
    }
  };
  // Grava em todos os caminhos (o que já tinha a lista fica igual); vale se ALGUM gravou.
  const gravar = () => {
    let algum = false;
    for (const c of caminhos) if (gravarEm(c)) algum = true;
    emDisco = algum;
    return algum;
  };
  return {
    tem: (id) => ids.has(String(id)),
    lista: () => [...ids],
    /** Guarda o id; true = ficou em disco (sobrevive ao reinício). false = só na memória deste processo. */
    guardar(id) {
      ids.add(String(id));
      return gravar();
    },
    tirar(id) {
      if (ids.delete(String(id))) gravar();
    },
    /** A lista em uso ainda NÃO está em disco (a última gravação falhou em todos os lugares). */
    pendenteDeDisco: () => !emDisco,
    /** Tenta de novo gravar a lista em disco, se a última vez falhou. Devolve se está em disco agora. */
    persistir() {
      if (emDisco) return true;
      return gravar();
    },
  };
}
