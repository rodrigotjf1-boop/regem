'use client';

import { useState } from 'react';
import { Dado, Faixa, Secao } from '@/components/convocacao/pecas';
import { deQuem } from '@/components/conta-do-dia/situacao';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { reais } from '@/lib/api-convocacao';
import { apiEntregadores, type EntregadorAberto, type NotaDoMei, type PagamentoDoMei as Pagamento } from '@/lib/api-entregadores';
import { toast } from '@/lib/toast';
import { depoisDaNota, diaDoInstante, diaInteiro, entregas, periodoEscrito, primeiroNome } from './textos';
import { useAcao } from './use-acao';

// O PAGAMENTO DO MEI (protótipo, aba "Entregadores"): as taxas em aberto, a NFS-e que falta ou a que está anexada e o último
// pagamento com a nota guardada. A nota paga as entregas que ELA cobre; as feitas depois ficam para a próxima. O valor vem do
// servidor, pela mesma conta do "Finalizar e pagar" (V74); a tela não soma.

const valor = (c: number | null) => (c == null ? '—' : reais(c));

/** Baixa a nota guardada: a que espera o pagamento ou a do último pago. */
export function useVerNfse(colaboradorId: string) {
  const [baixando, setBaixando] = useState(false);
  const ver = async (notaId: string, numero: string) => {
    setBaixando(true);
    try {
      const a = await apiEntregadores.arquivoDaNfse(colaboradorId, notaId);
      baixarAnexo(a.blob, a.nome ?? `nfse-${numero.replace(/[^0-9A-Za-z-]/g, '')}.pdf`);
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Não deu para baixar a NFS-e. Tente de novo.');
    } finally {
      setBaixando(false);
    }
  };
  return { baixando, ver };
}

function DialogoTirarNota({ colaboradorId, nota, aoFechar, aoMudar }: { colaboradorId: string; nota: NotaDoMei; aoFechar: () => void; aoMudar: () => void }) {
  const { ocupado, erro, fazer } = useAcao<'tirar'>();
  const tirar = () =>
    void fazer(
      'tirar',
      async () => {
        await apiEntregadores.tirarNfse(colaboradorId, nota.id);
        toast.success('NFS-e tirada. O pagamento volta a esperar a nota.');
        aoMudar();
      },
      'Não deu para tirar a NFS-e. Tente de novo.',
    );
  return (
    <Dialogo
      titulo={`Tirar a NFS-e nº ${nota.numero}?`}
      alerta
      aoFechar={aoFechar}
      voltarPara="pagamento-do-mei"
      rodape={
        <>
          <Button type="button" variant="outline" disabled={!!ocupado} onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" variant="destructive" disabled={!!ocupado} onClick={tirar}>
            {ocupado ? 'Tirando…' : 'Tirar a NFS-e'}
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-sm">
        <p className="m-0 break-words">O &quot;Finalizar e pagar&quot; volta a ficar travado até outra nota ser anexada.</p>
        {erro && (
          <p className="m-0 break-words font-semibold text-destructive" role="alert">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}

export function PagamentoDoMei({ e, p, desligado, aoMudar }: { e: EntregadorAberto; p: Pagamento; desligado: boolean; aoMudar: () => void }) {
  const [tirando, setTirando] = useState(false);
  const { baixando, ver } = useVerNfse(e.colaboradorId);
  const nota = p.nota;
  const aPagar = p.situacao !== 'nada_a_pagar';
  const mudouOValor = aPagar && nota && nota.valorCentavos != null && p.aPagarCentavos != null && nota.valorCentavos !== p.aPagarCentavos;

  return (
    <Secao id="pagamento-do-mei" titulo={aPagar ? `Pagamento de ${periodoEscrito(p.periodo)}` : 'Pagamento'}>
      {aPagar ? (
        <div className="space-y-1 rounded-md border border-border bg-secondary px-3 py-2">
          <p className="m-0 flex flex-wrap justify-between gap-x-3">
            <span className="min-w-0 break-words">
              Taxas por entrega de {periodoEscrito(p.periodo)} · {entregas(p.entregas)}
            </span>
            <span className="ml-auto whitespace-nowrap font-mono">{valor(p.aPagarCentavos)}</span>
          </p>
          <p className="m-0 flex flex-wrap justify-between gap-x-3 border-t border-border pt-1 font-bold">
            <span>A pagar contra a NFS-e</span>
            <span className="ml-auto whitespace-nowrap font-mono">{valor(p.aPagarCentavos)}</span>
          </p>
        </div>
      ) : (
        <p className="m-0 break-words">Nada a pagar agora: nenhuma entrega recebida espera pagamento.</p>
      )}
      {nota && p.depois && p.depois.entregas > 0 && <p className="m-0 break-words">{depoisDaNota(p.depois)}</p>}

      {p.situacao === 'falta' && (
        <Faixa tom="aviso" titulo="Falta a NFS-e">
          O pagamento só sai com a NFS-e do CNPJ {deQuem(primeiroNome(e.nome), e.sexo ?? null)} anexada. O MEI emite pelo sistema nacional da NFS-e.
        </Faixa>
      )}
      {p.situacao === 'falta' && !e.cnpjMascarado && (
        <Faixa tom="critico" titulo="Falta o CNPJ do MEI no cadastro">
          Sem ele não dá para conferir de quem é a nota. Informe em &quot;Editar o cadastro&quot;, aqui embaixo.
        </Faixa>
      )}
      {nota && (
        <>
          <dl className="m-0 space-y-1.5">
            <Dado rotulo="NFS-e">
              nº {nota.numero}, emitida em {diaInteiro(nota.emitidaEm)}
            </Dado>
            <Dado rotulo="Emitida por">CNPJ {nota.cnpjMascarado}</Dado>
            <Dado rotulo="Valor da nota">{valor(nota.valorCentavos)}</Dado>
          </dl>
          {mudouOValor && (
            <Faixa tom="aviso" titulo="O valor da nota não é mais o do pagamento">
              Uma entrega que esta nota cobre mudou: a nota é de {valor(nota.valorCentavos)} e as entregas dela agora somam {valor(p.aPagarCentavos)}. Tire esta nota e
              anexe a do valor de agora.
            </Faixa>
          )}
          <div className="flex flex-wrap gap-2">
            {/* O arquivo traz o valor: o servidor só entrega a quem vê valores em R$. */}
            {nota.valorCentavos != null && (
              <Button type="button" variant="outline" size="sm" disabled={baixando} onClick={() => void ver(nota.id, nota.numero)}>
                {baixando ? 'Baixando…' : 'Ver a NFS-e'}
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" disabled={desligado} onClick={() => setTirando(true)}>
              Tirar a NFS-e
            </Button>
          </div>
        </>
      )}
      {p.ultimaPaga && (
        <Faixa tom="ok" titulo={`Pago em ${diaDoInstante(p.ultimaPaga.pagoEm)}`}>
          Pelo &quot;Finalizar e pagar&quot;, com a NFS-e nº {p.ultimaPaga.numero}
          {p.ultimaPaga.valorCentavos != null ? `, de ${reais(p.ultimaPaga.valorCentavos)},` : ''} guardada junto do pagamento.
        </Faixa>
      )}
      <p className={`m-0 break-words text-xs ${texto2}`}>
        A loja não paga a contribuição patronal do INSS sobre a entrega do MEI (LC 123, a Lei Complementar do Simples, art. 18-B, §1º). Mas, presentes os elementos da
        relação de emprego, a loja assume todas as obrigações (§2º): o MEI não protege a loja.
      </p>
      {tirando && nota && (
        <DialogoTirarNota
          colaboradorId={e.colaboradorId}
          nota={nota}
          aoFechar={() => setTirando(false)}
          aoMudar={() => {
            setTirando(false);
            aoMudar();
          }}
        />
      )}
    </Secao>
  );
}
