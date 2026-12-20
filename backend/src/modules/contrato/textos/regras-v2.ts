import { aceite } from './clausulas-v2';
import { Clausula, dataBr, DocumentoMontado } from './comum';
import type { DadosDasRegras } from './regras-v1';

// O REGULAMENTO INTERNO, versão 2 (pergunta do dono de 20/12/2026: "eu tenho um regulamento interno, ele deve entrar no
// contrato?"). Vai JUNTO do contrato, no mesmo envelope, e não dentro dele: o contrato só o cita pela versão. Dentro das
// cláusulas, cada mudança do regulamento pediria novo acordo das duas partes (CLT, art. 468); à parte, a loja muda o texto e
// colhe nova ciência, e a vantagem tirada não atinge quem já trabalha (TST, Súmula 51, I). O texto é o que a loja escreveu em
// Pessoas › Contratação › Ajustes › Regulamento interno; a versão é o dia da última mudança, gravado pelo servidor. Sem texto,
// o envelope sai sem este item. NÃO MUDE ESTE ARQUIVO: texto novo = `regras-v3.ts`.

export const VERSAO_REGRAS_V2 = 'regras-v2';

/**
 * Os parágrafos do texto da loja: separados por linha em branco; sem nenhuma linha em branco (o texto colado do Word vem assim,
 * um artigo por linha), cada linha é um parágrafo. Nada é cortado: a pessoa assina o texto inteiro, e o tamanho já tem limite no
 * ajuste (20.000 letras, mig 584).
 */
export function paragrafosDoRegulamento(texto: string): string[] {
  const t = texto.replace(/\r\n?/g, '\n').trim();
  return t
    .split(/\n\s*\n/.test(t) ? /\n\s*\n/ : /\n/)
    .map((p) => p.replace(/[ \t]+\n/g, '\n').trim())
    .filter(Boolean);
}

export interface DadosDasRegrasV2 extends DadosDasRegras {
  intermitente: boolean;
}

export function regulamentoInternoV2(d: DadosDasRegrasV2): DocumentoMontado {
  const clausulas: Clausula[] = [
    ...paragrafosDoRegulamento(d.texto).map((p) => ({ titulo: null, texto: p })),
    {
      titulo: 'Como este regulamento vale',
      texto:
        'Faz parte do contrato de trabalho e não tira nenhum direito da lei, da convenção coletiva nem do contrato. Se mudar, a ' +
        'loja entrega a versão nova para nova ciência; a mudança que tire vantagem não vale para quem já trabalha (CLT, art. 468; ' +
        `TST, Súmula 51, I).${d.intermitente ? ' Recusar uma convocação nunca é falta nem traz punição (CLT, art. 452-A, §3º).' : ''}`,
    },
  ];
  return {
    codigo: 'regras',
    versao: VERSAO_REGRAS_V2,
    titulo: 'Regulamento interno da loja',
    abertura:
      `${d.nome}, CPF ${d.cpf}, recebeu o regulamento interno da loja ${d.loja}, versão de ${dataBr(d.versao)}, escrito abaixo, e se ` +
      'compromete a cumprir:',
    clausulas,
    aceite: aceite('regulamento', d.nome),
    resumo: `O regulamento da loja ${d.loja}, versão de ${dataBr(d.versao)}, com o compromisso de cumprir.`,
  };
}
