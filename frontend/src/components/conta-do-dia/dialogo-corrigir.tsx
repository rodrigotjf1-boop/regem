'use client';

import { useState } from 'react';
import { Faixa } from '@/components/convocacao/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import { apiContaDoDia, type ContaVista, type PagamentoLancado } from '@/lib/api-conta-do-dia';
import { lancarComChave } from './chave-da-tentativa';
import { CampoDoComprovante, CampoQuandoPagou } from './formulario-do-pagamento';
import { diaEHora } from './situacao';

// "CORRIGIR O LANÇAMENTO" (fora do protótipo, que só diz "lançamento errado se corrige com outro lançamento, que fica no
// histórico; nada se apaga", C:207): a hora do pagamento e/ou o comprovante, com o motivo. O valor não muda (é o líquido). Vai
// só o que mudou, com o lançamento que a tela mostrou (V141).

export function DialogoCorrigir({
  c,
  aoFechar,
  aoCorrigido,
  aoRecusado,
}: {
  c: ContaVista & { pagamento: NonNullable<ContaVista['pagamento']> };
  aoFechar: () => void;
  aoCorrigido: (r: PagamentoLancado) => void;
  aoRecusado: (frase: string) => void;
}) {
  const atual = c.pagamento;
  const [pagoEm, setPagoEm] = useState(atual.pagoEm);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);
  const quando = diaEHora(atual.pagoEm);
  const mudouAHora = !!pagoEm && pagoEm !== atual.pagoEm;
  const texto = motivo.trim();
  const pronto = (mudouAHora || !!arquivo) && !!pagoEm && texto.length >= 3 && texto.length <= 300;

  async function corrigir() {
    setGravando(true);
    setErro(null);
    const corpo = { lancamentoVistoId: atual.lancamentoId, motivo: texto, ...(mudouAHora ? { pagoEm } : {}), ...(arquivo ? { arquivo } : {}) };
    try {
      aoCorrigido(await lancarComChave('conta-correcao', { convocacaoId: c.convocacaoId, ...corpo }, (chave) => apiContaDoDia.corrigir(c.convocacaoId, { ...corpo, chave })));
      return;
    } catch (e) {
      const frase = e instanceof Error && e.message ? e.message : 'Não deu para corrigir o lançamento. Tente de novo.';
      if (e instanceof ApiError && [404, 409].includes(e.status)) {
        aoRecusado(frase);
        return;
      }
      setErro(frase);
    }
    setGravando(false);
  }

  return (
    <Dialogo
      titulo="Corrigir o lançamento"
      fecharNoFundo={false}
      aoFechar={() => !gravando && aoFechar()}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={gravando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" disabled={!pronto || gravando} onClick={() => void corrigir()}>
            {gravando ? 'Corrigindo…' : 'Corrigir e mandar o recibo'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {erro && <Faixa tom="critico" titulo={erro} alerta />}
        <p className="m-0 break-words">
          O lançamento de {quando.dia}, {quando.hora} fica no histórico; a correção vale daqui em diante e o recibo sai de novo.
        </p>
        <CampoQuandoPagou id="conta-corrigir-pago-em" valor={pagoEm} aoMudar={setPagoEm} desligado={gravando} focoInicial />
        <CampoDoComprovante id="conta-corrigir-comprovante" rotulo="Comprovante do Pix (PDF ou foto)" arquivo={arquivo} aoEscolher={setArquivo} desligado={gravando} />
        <div className="space-y-1">
          <Label htmlFor="conta-corrigir-motivo">Motivo da correção</Label>
          <textarea
            id="conta-corrigir-motivo"
            value={motivo}
            maxLength={300}
            disabled={gravando}
            onChange={(e) => setMotivo(e.target.value)}
            className="min-h-[72px] w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <p className={`m-0 break-words text-xs ${texto2}`}>Mude a hora do pagamento, o comprovante ou os dois. O valor não muda: é o líquido da conta.</p>
      </div>
    </Dialogo>
  );
}
