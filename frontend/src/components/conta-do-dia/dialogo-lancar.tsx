'use client';

import { useState } from 'react';
import { Faixa } from '@/components/convocacao/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import { apiContaDoDia, previaDoErro, type ContaVista, type PagamentoLancado, type PreviaDoPagamento } from '@/lib/api-conta-do-dia';
import { reais } from '@/lib/api-convocacao';
import { lancarComChave } from './chave-da-tentativa';
import { aQuem, dessaPessoa, diaEHora } from './situacao';

// "LANÇAR O PAGAMENTO DE R$ 515,60?" (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia",
// C:205–209): confirma o que vai ser gravado, com o líquido da prévia do servidor para o mês do pagamento. O que a pessoa viu
// vai junto (o líquido, a versão da conta e as contas já pagas no mês — V141): outra conta lançada no meio troca o líquido
// aqui mesmo, e a conta que mudou fecha o diálogo para reler.

export function DialogoLancar({
  c,
  pagoEm,
  arquivo,
  previa: primeira,
  aoFechar,
  aoLancado,
  aoRecusado,
}: {
  c: ContaVista & { formulario: NonNullable<ContaVista['formulario']> };
  pagoEm: string;
  arquivo: File;
  previa: PreviaDoPagamento;
  aoFechar: () => void;
  aoLancado: (r: PagamentoLancado) => void;
  /** A conta mudou (ou já foi paga): quem abriu fecha e relê, com a frase do servidor à vista. */
  aoRecusado: (frase: string) => void;
}) {
  const [previa, setPrevia] = useState(primeira);
  const [erro, setErro] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);
  const { nome, primeiroNome, sexo } = c.pessoa;
  const quando = diaEHora(pagoEm);
  const chave = (c.formulario.chavePix ?? '').split(',')[0];

  async function lancar() {
    setGravando(true);
    setErro(null);
    try {
      const r = await lancarComChave('conta-pagamento', { convocacaoId: c.convocacaoId, pagoEm, arquivo }, (k) =>
        apiContaDoDia.pagar(c.convocacaoId, {
          arquivo,
          chave: k,
          pagoEm,
          liquidoVistoCentavos: previa.liquidoCentavos,
          versaoVista: c.versao,
          marcaDoMesVista: previa.marcaDoMes,
        }),
      );
      aoLancado(r);
      return;
    } catch (e) {
      const nova = previaDoErro(e);
      const frase = e instanceof Error && e.message ? e.message : 'Não deu para lançar o pagamento. Tente de novo.';
      if (nova) setPrevia(nova);
      else if (e instanceof ApiError && [404, 409].includes(e.status)) {
        aoRecusado(frase);
        return;
      }
      setErro(frase);
    }
    setGravando(false);
  }

  return (
    <Dialogo
      titulo={`Lançar o pagamento de ${reais(previa.liquidoCentavos)}?`}
      alerta
      fecharNoFundo={false}
      aoFechar={() => !gravando && aoFechar()}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={gravando} onClick={aoFechar} data-foco-inicial>
            Voltar
          </Button>
          <Button type="button" disabled={gravando} onClick={() => void lancar()}>
            {gravando ? 'Lançando…' : 'Lançar e mandar o recibo'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        {erro && <Faixa tom="critico" titulo={erro} alerta />}
        <p className="m-0 break-words">
          Pago {aQuem(nome, sexo)} no Pix, à chave {chave}, em {quando.dia}, às {quando.hora}, com o comprovante. O recibo vai agora ao WhatsApp{' '}
          {dessaPessoa(primeiroNome, sexo)}, com o link para confirmar, e não volta atrás.
        </p>
        {previa.liquidoCentavos !== c.formulario.valorCentavos && !erro && (
          <Faixa tom="aviso" titulo={`O líquido é ${reais(previa.liquidoCentavos)}, e não ${reais(c.formulario.valorCentavos)}`}>
            O INSS segue o mês do pagamento ({previa.mes}): {reais(previa.inssCentavos)} nesta conta.
          </Faixa>
        )}
        {previa.ir.aConfirmar && (
          <Faixa tom="aviso" titulo="Imposto de renda: a contabilidade confirma">
            O líquido sai sem a retenção; se houver imposto, ela acerta no fechamento do mês.
          </Faixa>
        )}
        <p className={`m-0 break-words text-xs ${texto2}`}>Lançamento errado se corrige com outro lançamento, que fica no histórico; nada se apaga.</p>
      </div>
    </Dialogo>
  );
}
