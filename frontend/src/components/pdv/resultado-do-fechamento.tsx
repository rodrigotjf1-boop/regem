'use client';

import { Button } from '@/components/ui/button';
import { listaDeRotulos, MAQUININHA, rotuloCurto, textoDaTroca, vendasEm } from '@/lib/contagem-da-maquininha';

/* eslint-disable @typescript-eslint/no-explicit-any */

const brl = (n: number) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const comSinal = (n: number) => `${n > 0 ? '+' : ''}${brl(n)}`;
const zero = (n: unknown) => Math.abs(Number(n) || 0) < 0.01;

/**
 * O turno fechado (protótipo `mockups/regem-caixa-que-bate.html`, FT-7): primeiro se o caixa bateu, pela soma de tudo o que foi contado,
 * depois a conta (abertura, vendas, suprimentos e sangrias), e as formas embaixo. A forma que cobre a outra não é erro de ninguém.
 */
export function ResultadoDoFechamento({ turno, resultado, recebidosOutroDia, aoConcluir }: {
  turno: string;
  resultado: any;
  /** "2 recebimentos de pedidos de dias anteriores — R$ 80,00", quando houve. */
  recebidosOutroDia: string | null;
  aoConcluir: () => void;
}) {
  const semContar = (Array.isArray(resultado.naoConferidas) ? resultado.naoConferidas : []) as { chave: string; rotulo: string; esperado: number }[];
  const faltaContar = semContar.reduce((s, f) => s + Number(f.esperado || 0), 0);
  const formas = Object.keys({ ...resultado.esperadoPorForma, ...resultado.informadoPorForma });
  const contou = formas.some((f) => resultado.informadoPorForma?.[f] !== null);
  const diferenca = Number(resultado.diferenca) || 0;
  const bateu = zero(diferenca);
  const titulo = !contou
    ? 'Nada foi contado'
    : bateu
      ? semContar.length ? 'O que foi contado bateu' : 'O caixa bateu'
      : `${diferenca < 0 ? 'Faltaram' : 'Sobraram'} ${brl(Math.abs(diferenca))}`;
  const tom = !bateu ? 'bg-destructive/10 text-destructive' : semContar.length ? 'bg-warn/10 text-warn' : 'bg-ok/10 text-ok';
  const conta = resultado.conta as { abertura: number; vendas: number; suprimentos: number; sangrias: number; outrasSaidas: number } | undefined;
  const linhas: [string, string, boolean?][] = conta
    ? [
        ['Troco da abertura', brl(conta.abertura)],
        ['Vendas do turno', brl(conta.vendas)],
        ...(zero(conta.suprimentos) ? [] : [['Suprimentos', comSinal(conta.suprimentos)] as [string, string]]),
        ...(zero(conta.sangrias) ? [] : [['Sangrias', brl(conta.sangrias)] as [string, string]]),
        ...(zero(conta.outrasSaidas) ? [] : [['Outras saídas', brl(conta.outrasSaidas)] as [string, string]]),
        ['Tinha de ter', brl(resultado.esperado), true],
        ...(semContar.length ? [[`Sem contar: ${listaDeRotulos(semContar)}`, brl(faltaContar)] as [string, string]] : []),
        ['Foi contado', contou ? brl(resultado.informado) : 'nada', true],
      ]
    : [];

  return (
    <>
      <h3 className="font-display font-semibold">Turno {turno} encerrado</h3>
      <div role="status" data-resultado-do-turno className={`mt-3 rounded-lg px-3 py-3 text-center ${tom}`}>
        <p className="font-display text-xl font-bold">{titulo}</p>
        {resultado.alertou && (
          // "Avisada" só quando o servidor confirma que gravou (FIN-R2-16). O servidor antigo da loja não manda o campo: vale o texto de antes.
          <p className="mt-0.5 text-sm font-semibold">
            Acima do limite de {brl(resultado.limite)}:{' '}
            {resultado.ocorrenciaRegistrada === false ? 'a ocorrência para a gestão NÃO foi registrada. Avise o gerente.' : 'a gestão foi avisada.'}
          </p>
        )}
      </div>

      {linhas.length > 0 && (
        <dl data-conta-do-turno className="mt-3 divide-y divide-border rounded-md border border-border text-sm">
          {linhas.map(([rotulo, valor, forte]) => (
            <div key={rotulo} className={`flex flex-wrap items-baseline justify-between gap-x-3 px-3 py-1.5 ${forte ? 'bg-secondary font-bold' : ''}`}>
              <dt>{rotulo}</dt>
              <dd className="whitespace-nowrap font-mono">{valor}</dd>
            </div>
          ))}
        </dl>
      )}

      {/* Em lista, sem tabela: nenhuma barra de rolagem para o lado (V45). A forma em branco sai "não conferido", nunca "contado R$ 0,00". */}
      <p id="caixa-por-forma" className="mb-1 mt-3 text-xs font-medium">Por forma</p>
      <ul aria-label="Comparativo do fechamento por forma de pagamento" className="divide-y divide-border rounded-md border border-border">
        {formas.map((f) => {
          const contado = resultado.informadoPorForma?.[f];
          const naoConferida = contado === null;
          const dif = Number(resultado.diferencaPorForma?.[f] ?? 0);
          return (
            <li key={f} data-forma={f} className="px-3 py-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold">{rotuloCurto(f)}</span>
                {naoConferida ? (
                  <span className="text-xs font-bold text-warn">não conferido</span>
                ) : (
                  <span className="whitespace-nowrap font-mono font-semibold">{comSinal(dif)}</span>
                )}
              </div>
              {f === MAQUININHA && resultado.juntas && <p className="text-xs text-muted-foreground">{resultado.juntas}</p>}
              <p className="font-mono text-xs text-muted-foreground">
                {naoConferida ? '' : `contado ${brl(contado ?? 0)} · `}esperado {brl(resultado.esperadoPorForma?.[f] ?? 0)}
              </p>
            </li>
          );
        })}
        {/* O servidor de antes não manda a conta: o total fica aqui. */}
        {!conta && (
          <li className="bg-secondary px-3 py-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 font-bold">
              <span>{semContar.length ? 'Formas contadas' : 'Total'}</span>
              <span className="whitespace-nowrap font-mono">{comSinal(diferenca)}</span>
            </div>
            <p className="font-mono text-xs text-muted-foreground">
              contado {brl(resultado.informado)} · esperado {brl(resultado.esperadoContado ?? resultado.esperado)}
            </p>
          </li>
        )}
      </ul>

      {/* FT-4: a venda entrou numa forma e foi paga na outra. O total é que vale. */}
      {resultado.trocaEntreFormas && (
        <p role="note" data-troca-entre-formas className="mt-2 rounded-md bg-secondary px-3 py-2 text-sm">
          {textoDaTroca(resultado.trocaEntreFormas)} Não muda o total.
        </p>
      )}
      {((resultado.foraDoCaixa ?? []) as { chave: string; rotulo: string; vendas: number; valor: number }[]).map((f) => (
        <p key={f.chave} data-fora-do-caixa className="mt-2 text-xs">
          Fora do caixa: {rotuloCurto(f.chave, f.rotulo)}, <span className="whitespace-nowrap font-mono">{brl(f.valor)}</span> em {vendasEm(f.vendas)}.
        </p>
      ))}
      {semContar.length > 0 && (
        <p role="note" className="mt-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
          <b>Ficou sem contar: {listaDeRotulos(semContar)}</b> (esperado {brl(faltaContar)}). Não entra na diferença; o fechamento registra que não foi
          conferido. Confira antes de abrir o próximo turno.
        </p>
      )}
      {recebidosOutroDia && (
        <p role="note" className="mt-2 rounded-md border border-border px-3 py-2 text-xs">{recebidosOutroDia}: entraram neste turno.</p>
      )}
      <Button type="button" className="mt-4 w-full" onClick={aoConcluir}>Concluir</Button>
    </>
  );
}
