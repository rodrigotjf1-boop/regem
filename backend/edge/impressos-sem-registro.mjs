// O CUPOM QUE SAIU E NÃO FOI REGISTRADO (IMP-R1-03, auditoria de Impressão, 28/11/2026). O papel saiu e as três tentativas de
// gravar "impresso" falharam (banco reiniciando, conexão caída): a reserva vencia e o MESMO cupom saía de novo. Agora o id fica
// num arquivo até a gravação entrar — o worker grava antes de pegar trabalho novo e, se a fila lhe entregar esse id de novo,
// marca sem imprimir. O arquivo sobrevive ao reinício do serviço (a estação e o agente já guardavam isto — `lembrarImpresso`).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Um conjunto de ids guardado em `arquivo` (JSON). Nunca lança: arquivo ausente ou estragado começa vazio. */
export function registroLocal(arquivo) {
  let ids = new Set();
  try {
    const v = JSON.parse(readFileSync(arquivo, 'utf8'));
    if (Array.isArray(v)) ids = new Set(v.map(String));
  } catch {
    /* sem arquivo (o normal) ou estragado: começa vazio */
  }
  const gravar = () => {
    try {
      mkdirSync(dirname(arquivo), { recursive: true });
      const tmp = `${arquivo}.tmp`;
      writeFileSync(tmp, JSON.stringify([...ids]));
      renameSync(tmp, arquivo); // troca inteira: nunca fica um arquivo pela metade
      return true;
    } catch (e) {
      console.error(`  ! não gravei ${arquivo}: ${e?.message ?? e}`);
      return false;
    }
  };
  return {
    tem: (id) => ids.has(String(id)),
    lista: () => [...ids],
    guardar(id) {
      ids.add(String(id));
      return gravar();
    },
    tirar(id) {
      if (ids.delete(String(id))) gravar();
    },
  };
}
