'use client';

import { useId, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiConsumo } from '@/lib/api-lucro';
import { emReais, quantos } from '@/lib/conciliacao';
import { centavosDoCampo, contratoGuardado, foraDaSoma, fraseDaFidelidade, linhaDaQueda, reaisNoCampo, resumoDaInternet, type InternetNaTela } from '@/lib/contas-de-consumo';
import { toast } from '@/lib/toast';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { TextoParaCopiar } from '../taxas/vale-e-maquininha';
import { Valor } from '../pecas';

// A INTERNET DE UMA LOJA (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-13): as quedas que o servidor da loja mediu, o desconto que
// elas dão, o contrato e o pedido de propostas. O computador da loja desligado não é queda da internet: fica fora da soma, e a tela diz.

const PROPOSTA = 'internet-proposta';

export function GavetaDaInternet({ i, hoje, presidente, voltarPara, aoFechar, aoReler }: {
  i: InternetNaTela;
  hoje: string;
  presidente: boolean;
  voltarPara: string;
  aoFechar: () => void;
  aoReler: () => void;
}) {
  const [pedindo, setPedindo] = useState(false);
  const { texto } = resumoDaInternet(i, hoje);
  const desconto = i.meses.some((m) => !!m.descontoCentavos);
  const teve = i.meses.some((m) => m.quedas.length > 0);
  const fidelidade = i.contrato && fraseDaFidelidade(i.contrato, hoje);
  return (
    <>
      <Gaveta
        titulo="Internet"
        aoFechar={aoFechar}
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
              Fechar
            </Button>
            {i.proposta && (
              <Button type="button" id={PROPOSTA} className={BOTAO_DO_PE} onClick={() => setPedindo(true)}>
                Pedir duas propostas
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4" data-internet={i.unidadeId}>
          <p className="break-words text-sm">{i.loja}</p>
          <Faixa tom={i.semSinalDesde ? 'aviso' : 'info'} titulo={desconto ? 'Tem desconto a receber' : undefined}>
            {desconto ? 'Ele vem sozinho, em até dois meses. Confira na conta da internet.' : texto}
          </Faixa>
          {i.meses.map((m) => (
            <Secao key={m.mes} titulo={`As quedas de ${m.nome.toLowerCase()}`}>
              {m.quedas.length === 0 ? (
                <p className="text-sm">Nenhuma queda.</p>
              ) : (
                <>
                  <ul className="divide-y divide-border text-sm">
                    {m.quedas.map((q) => (
                      <li key={q.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 first:pt-0">
                        <span className="min-w-0 break-words">{linhaDaQueda(q)}</span>
                        <b className="whitespace-nowrap">{q.duracao}</b>
                      </li>
                    ))}
                  </ul>
                  <Pares>
                    <Par rotulo="No total">
                      {m.total}, em {quantos(m.quedas.length, 'queda', 'quedas')}
                    </Par>
                    {m.descontoCentavos !== null && (
                      <Par rotulo="Desconto">
                        <Valor forte>{emReais(m.descontoCentavos)}</Valor>
                      </Par>
                    )}
                  </Pares>
                </>
              )}
              {m.foraDaConta > 0 && <p className={`break-words text-sm ${texto2}`}>{foraDaSoma(m.foraDaConta)}</p>}
            </Secao>
          ))}
          <p className={`break-words text-sm ${texto2}`}>É a hora em que o servidor da loja perdeu a conexão com o Regem. Quando é o computador que desliga, eu não conto como queda da internet.</p>
          {presidente && teve && !desconto && !i.contrato?.mensalCentavos && <p className="break-words text-sm">Para eu fazer a conta do desconto, diga abaixo quanto você paga por mês.</p>}
          {fidelidade && (
            <Faixa tom={fidelidade.tom} titulo="A fidelidade">
              {fidelidade.texto}
            </Faixa>
          )}
          {presidente && <Contrato i={i} hoje={hoje} aoReler={aoReler} />}
        </div>
      </Gaveta>
      {pedindo && i.proposta && (
        <TextoParaCopiar titulo="Pedir duas propostas" id="internet-proposta-texto" texto={i.proposta} aoFechar={() => setPedindo(false)}>
          Copie e mande às empresas que atendem a rua da loja.
        </TextoParaCopiar>
      )}
    </>
  );
}

/** Quanto custa por mês e até quando vai a fidelidade. Vazio também é resposta. Se outra pessoa mudou no meio, o que esta escreveu fica no campo. */
function Contrato({ i, hoje, aoReler }: { i: InternetNaTela; hoje: string; aoReler: () => void }) {
  const id = useId();
  const c = i.contrato;
  const [porMes, setPorMes] = useState(reaisNoCampo(c?.mensalCentavos ?? null));
  const [ate, setAte] = useState(c?.fidelidadeAte ?? '');
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState<{ qual: 'valor' | 'dia' | 'servidor'; texto: string } | null>(null);
  const centavos = centavosDoCampo(porMes);
  const mudou = centavos !== (c?.mensalCentavos ?? null) || (ate || null) !== (c?.fidelidadeAte ?? null);

  const salvar = async () => {
    if (indo) return;
    if (centavos === undefined || centavos === 0) {
      setErro({ qual: 'valor', texto: 'Escreva quanto você paga por mês, ou deixe vazio.' });
      document.getElementById(`${id}-valor`)?.focus();
      return;
    }
    setIndo(true);
    setErro(null);
    try {
      await apiConsumo.internet({ loja: i.unidadeId, mensalCentavos: centavos, fidelidadeAte: ate || null, versao: c?.versao ?? 0 });
      toast.success('Contrato guardado.');
      aoReler();
    } catch (e) {
      setErro({ qual: 'servidor', texto: handleApiError(e, 'Não consegui guardar o contrato agora.') });
      aoReler();
    } finally {
      setIndo(false);
    }
  };
  return (
    <section className="border-t border-border pt-4">
      <form
        className="space-y-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        <h3 className="font-display text-base font-bold">O contrato</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${id}-valor`}>Por mês, em reais</Label>
            <Input
              id={`${id}-valor`}
              inputMode="decimal"
              autoComplete="off"
              value={porMes}
              placeholder="189,90"
              aria-invalid={erro?.qual === 'valor' || undefined}
              onChange={(e) => {
                setPorMes(e.target.value);
                setErro(null);
              }}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${id}-ate`}>Fidelidade até</Label>
            <Input
              id={`${id}-ate`}
              type="date"
              value={ate}
              onChange={(e) => {
                setAte(e.target.value);
                setErro(null);
              }}
            />
          </div>
        </div>
        {erro && (
          <Faixa tom="critico" aoVivo>
            {erro.texto}
          </Faixa>
        )}
        <Button type="submit" variant="outline" className={BOTAO_DO_PE} disabled={indo || !mudou}>
          {indo ? 'Guardando…' : 'Salvar o contrato'}
        </Button>
        <p className={`break-words text-sm ${texto2}`}>Se você sair antes, a multa é só do que falta, e nunca passa do desconto que você ganhou.</p>
        {c && (c.mensalCentavos !== null || c.fidelidadeAte) && (
          <p className={`break-words text-xs ${texto2}`}>
            {contratoGuardado(c, hoje)}
          </p>
        )}
      </form>
    </section>
  );
}
